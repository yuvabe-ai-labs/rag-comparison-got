# How This System Works

A walkthrough of the whole pipeline: one text file goes in, and three different
RAG systems (Vector, Graph, Hybrid) compete to answer questions about it, with an
LLM judge scoring the results.

Every number in this document was measured from the committed data files, not
estimated.

---

## 0. The Big Picture

There is one source document. It gets chunked once, and then those chunks feed
**two independent indexes**:

```mermaid
flowchart TD
    DOC["Game of Thrones All Synopsis.txt<br/>73 episodes, 644 KB"]
    CHUNKS["851 chunks<br/>data/chunks/chunks.jsonl"]

    DOC -->|chunkText.ts| CHUNKS

    CHUNKS -->|vectorIndex.ts| VEC["Vector store<br/>851 x 1536 floats"]
    CHUNKS -->|extractGraph.ts| TRIP["2,052 raw triples"]
    TRIP -->|resolveEntities.ts| RES["275 entities<br/>1,915 resolved triples"]
    RES -->|buildGraph.ts| NEO["Neo4j<br/>275 nodes, 1,172 edges"]

    VEC --> VRAG["Vector RAG"]
    NEO --> GRAG["Graph RAG"]
    VRAG --> HRAG["Hybrid RAG"]
    GRAG --> HRAG

    VRAG --> JUDGE["LLM judge<br/>5-dimension rubric"]
    GRAG --> JUDGE
    HRAG --> JUDGE
```

The central bet of the project: **vector RAG retrieves by similarity, graph RAG
retrieves by traversal.** Those are different operations, and each one fails
where the other succeeds. The Hybrid method exists to test whether you can just
have both.

**Models used** (configured in `.env.local`):

| Role | Model | Where |
|---|---|---|
| Embeddings | `text-embedding-3-small` (1536-dim) | `src/lib/openai.ts` |
| Extraction, Cypher, answers, judging | `gpt-4o-mini` (`OPENAI_MODEL`) | `src/lib/openai.ts` |

Everything that calls the LLM uses `temperature: 0`, because every LLM step here
is an extraction or translation task, not a creative one.

---

## 1. The Input Document

`data/Game of Thrones All Synopsis.txt` is a single plain-text file of episode
synopses, 11,774 lines and roughly 645,000 characters. It has a regular structure
that the whole pipeline leans on:

```
S1, Ep1
Winter Is Coming
•  Three men set out on horseback on a snowy landscape from the Wall...
•  ...

S1, Ep2
The Kingsroad
•  ...
```

Three things matter here: an episode marker line (`S1, Ep1`), a title line
immediately after it, and then bulleted body paragraphs. Because that structure is
reliable, the chunker can use it instead of blindly cutting the file into
equal-sized blocks.

---

## 2. Chunking

**Script:** [`scripts/chunkText.ts`](../scripts/chunkText.ts) · **Run:** `npm run build:chunks` · **Output:** `data/chunks/chunks.jsonl`

Chunking happens in two stages, and the reason it is two stages rather than one is
worth understanding.

### Stage 1 — Split into episode documents

The file is scanned line by line for the regex `/^S\s*(\d+)\s*,\s*Ep\s*(\d+)\b/i`.
Each match starts a new episode; the next non-blank line becomes its title, and
everything after that is its body until the next marker.

Each episode becomes one *document* with a zero-padded id:

- `S1, Ep1` → `document_id: "s01e01"`, `title: "Winter Is Coming"`
- `S10, Ep3` → `document_id: "s10e03"`

This produced **73 episode documents**. The padding matters — it makes ids sort
correctly and keeps them uniform in width.

### Stage 2 — Split each episode body into chunks

Episode bodies are far too long to embed as single units, so each one is split
further. First the text is normalized: bullet glyphs (`•·◦●`) are stripped and all
runs of whitespace collapse to single spaces.

Then the body is split into sentences on `/(?<=[.!?])\s+/` — a lookbehind, so the
punctuation stays attached to the sentence it ends. **Chunks are then built out of
whole sentences, never fragments.** The algorithm greedily adds sentences to the
current chunk until adding one more would exceed **1000 characters**, then stops.

This is the key chunking decision. A naive character-based splitter would cut
mid-sentence and produce chunks starting with things like `"...ed Stark beheads
the"`. Both downstream consumers hate that: an embedding of a half-sentence is
semantically muddy, and the triple extractor reading a truncated clause will
either miss the fact or get its direction wrong.

### The overlap

After emitting a chunk, the algorithm walks *backwards* from the chunk's end,
accumulating sentence lengths until it has covered at least **150 characters**.
That point becomes the start of the next chunk. So consecutive chunks share
roughly 150 characters — a sentence or two of trailing context.

Overlap exists because facts straddle boundaries. If one sentence says "Ned rides
south" and the next says "His daughter Arya goes with him," a hard cut between
them loses the link between "his" and Ned. The overlap gives the second chunk
enough context to stand alone.

There is a guard worth noting: `start = Math.max(start + 1, nextStart)`. The
chunk start always advances by at least one sentence. Without it, a single
sentence longer than the overlap window could make the loop never advance and hang
forever.

### What comes out

851 chunks, each a line of JSON:

```json
{
  "document_id": "s01e01",
  "chunk_id": "s01e01_0001",
  "title": "Winter Is Coming",
  "text": "Three men set out on horseback on a snowy landscape from the Wall. ..."
}
```

| Measure | Value |
|---|---|
| Total chunks | 851 |
| Episodes | 73 |
| Chunk size (min / avg / max) | 171 / 921 / 1000 chars |
| Chunks per episode (min / avg / max) | 4 / 11.7 / 28 |

Average 921 against a 1000 cap tells you the sentence-alignment is working: chunks
fill up close to the limit and stop at a natural boundary. The 171-char minimum is
just an episode's last leftover chunk.

**`chunk_id` is the backbone of the entire project.** It is the citation unit for
vector RAG, and it is also stamped onto every extracted triple, so a graph edge can
point back at the exact sentence that produced it. Both systems cite the same
identifiers, which is what makes their evidence comparable.

---

## 3. Vector RAG

### 3a. Building the index

**Script:** [`scripts/vectorIndex.ts`](../scripts/vectorIndex.ts) · **Run:** `npm run build:vector`

Each chunk is embedded as `title + "\n" + text`, not text alone. Titles name key
entities ("Winter Is Coming", "The Rains of Castamere"), so folding the title in
gives the vector extra semantic signal for free.

The 851 texts go to `text-embedding-3-small` in batches of 64, producing 1536-dim
vectors. Storage is deliberately split into two files:

- **`data/vector/meta.json`** — model name, dim, count, and the chunk records (ids, title, text, a SHA-1 of the text). No vectors.
- **`data/vector/embeddings.bin`** — the raw Float32 bytes, row-major: chunk `i`'s vector occupies floats `[i*1536, (i+1)*1536)`. About 5.2 MB.

Why split? If the vectors lived inside the JSON, every startup would parse ~1.3
million numbers from text — slow, and it allocates a JS number object per float.
Instead [`src/lib/vectorStore.ts`](../src/lib/vectorStore.ts) reads the `.bin` once
into a single `Float32Array` and hands out **zero-copy views**:

```ts
vectorAt(i) { return vectors.subarray(i * dim, (i + 1) * dim); }
```

`subarray` returns a window onto the same memory — no copy, no allocation per
query. The store is cached in a module-level variable, so it loads once per
process. On load it checks that `bin_floats === count * dim` and throws if not,
which catches the classic bug of a stale `.bin` paired with a fresh `meta.json`.

### 3b. Answering a question

**Library:** [`src/lib/vectorRag.ts`](../src/lib/vectorRag.ts) · **Run:** `npm run ask -- "..."`

This is not plain cosine-similarity search. There are four steps.

```mermaid
flowchart LR
    Q["Question"] --> EXP["1. Query expansion"]
    EXP --> EMB["2. Embed + cosine<br/>top 30 candidates"]
    EMB --> RR["3. Hybrid rerank<br/>top 10"]
    RR --> ANS["4. Grounded answer"]
```

**Step 1 — Query expansion.** A hand-built dictionary of ~70 domain aliases maps
query words to alternates: `ned → ["eddard stark", "lord stark", "stark"]`,
`jon → ["jon snow", "bastard", "snow", "aegon targaryen"]`, `betray → ["betrayal",
"traitor", "treachery", "turncloak"]`. Matching expansions are appended to the
question text before embedding:

```
How did Ned die?
Relevant alternate wording: eddard, lord, stark
```

This pulls the query vector toward how the corpus actually words things. The
synopses say "Eddard Stark"; users type "Ned".

**Step 2 — Candidate retrieval.** The expanded query is embedded, then compared by
cosine similarity against **all 851** chunk vectors. It is a brute-force linear
scan — no ANN index, no clustering. At 851 × 1536 that is about 1.3 million
multiply-adds, which is microseconds. An approximate index here would add
dependencies and *lose* recall to buy speed that isn't needed. The top
**30** (`DEFAULT_CANDIDATE_K`) survive.

**Step 3 — Hybrid rerank.** Those 30 are rescored on a weighted blend:

```
score = 0.62 x embedding_score    (cosine similarity)
      + 0.25 x lexical_score      (query-term coverage + phrase bonus)
      + 0.13 x cue_score          (domain term density, question-type aware)
```

- **Lexical** is the fraction of expanded query terms literally present in the chunk, plus `0.04` per matched multi-word phrase (`"house stark"`, `"red wedding"`, `"tower of joy"`). This is what rescues exact-name matching, which pure embeddings are notoriously loose about.
- **Cue** first classifies the question into flags — `asks_conflict`, `asks_conspiracy`, `asks_political`, `asks_explanation`, `asks_family`, `asks_hierarchy` — then rewards chunks dense in the matching vocabulary. Ask about a killing and chunks containing "slain", "murder", "executed" get boosted.

The blend is a soft correction, not a veto: embeddings still carry most of the
weight, and lexical/cue signals reorder within an already-plausible candidate set.
Results are deduped by `document_id + chunk_id` and the top **10**
(`DEFAULT_TOP_K`) go forward.

**Step 4 — Grounded synthesis.** The 10 chunks are formatted into a context block
(each with its ids, score, matched terms, and full text) and sent to `gpt-4o-mini`
under strict instructions:

> You have NO prior knowledge of this domain. Answer strictly and only from the
> retrieved context provided. If the context does not contain enough information,
> say "I cannot answer from the provided context."

That constraint is essential to the experiment's validity. Game of Thrones is
heavily represented in any LLM's training data, so without it the model would
answer from memory and you would be benchmarking recall of the TV show, not
retrieval quality.

Alongside the answer, each chunk yields an **evidence snippet**: the chunk is cut
into sentence windows (single sentences, plus adjacent pairs when the first is
under 220 chars), each window is scored by query-term and domain-term overlap, and
the best one is returned, capped at 320 chars. This gives the UI and the judge a
short, quotable citation instead of a 1000-character wall.

### Where vector RAG breaks down

It retrieves the *k most similar chunks*. So:

- **"List every character Arya kills"** — her kills are scattered across dozens of episodes. Ten chunks cannot hold them all, so the list is always partial.
- **"How many characters belong to House Lannister?"** — counting requires seeing every member at once. Similarity gives you the ten most Lannister-ish passages.
- **"How is Jon Snow connected to Tywin Lannister?"** — the connection is a *chain* through intermediate people. No single chunk contains it, so no retrieval of chunks can find it.

These are not tuning problems. They are the shape of the retrieval operation. That
is the motivation for the graph.

---

## 4. The Graph

### 4a. The schema: a closed ontology

**File:** [`src/lib/graphSchema.ts`](../src/lib/graphSchema.ts)

This is the single most important design decision in the graph half, and it is a
deliberate restriction: **the LLM is never allowed to invent node or relationship
types.** The ontology is fixed in code, and everything else — the extraction
prompt, the validator, the loader, the text-to-Cypher prompt — is generated from
this one file.

**6 node types:**

| Type | Meaning |
|---|---|
| `Character` | a named person (Ned Stark, Arya, Cersei) |
| `House` | a noble house (House Stark, House Lannister) |
| `Location` | a place (Winterfell, The Wall) |
| `Title` | a position or rank (King, Hand of the King) |
| `Group` | an organisation or faction (Night's Watch, Unsullied) |
| `Event` | a named happening (Red Wedding, Battle of Blackwater) |

**20 relationship types**, each declaring its allowed subject types, object types,
and direction:

- *Kinship:* `PARENT_OF` (parent→child), `SIBLING_OF`, `MARRIED_TO`, `BASTARD_OF` (child→parent)
- *Allegiance:* `MEMBER_OF_HOUSE`, `SWORN_TO`, `ALLIED_WITH`, `RULES`, `MEMBER_OF_GROUP`
- *Actions:* `KILLED` (killer→victim), `CAPTURED`, `IMPRISONED`, `BETRAYED`, `SAVED`, `CROWNED`
- *Titles & places:* `HOLDS_TITLE`, `LOCATED_AT`, `TRAVELED_TO`
- *Events:* `PARTICIPATED_IN`, `OCCURRED_AT`

Why closed? Open-ended extraction ("pull out whatever relationships you find")
produces `KILLED`, `killed`, `SLEW`, `MURDERED`, `caused_death_of` — five names for
one relation. The graph then cannot be queried, because no query knows all the
spellings, and it cannot be merged, because nothing lines up. A small fixed
vocabulary is precisely what makes multi-hop and aggregation queries possible.
Recall is traded for queryability, on purpose.

The schema also encodes **direction and type constraints**, enforced by
`isRelationTypeAllowed(relation, subjectType, objectType)`. `KILLED` may only
target a `Character` — never a House, Title, or Event. This single function is
called at two separate stages (extraction and loading), so a mistyped triple is
rejected twice.

### 4b. Extraction: text → triples

**Script:** [`scripts/extractGraph.ts`](../scripts/extractGraph.ts) · **Run:** `npm run extract:graph` · **Output:** `data/graph/triples.jsonl`

Each of the 851 chunks is sent to `gpt-4o-mini` (4 workers in parallel, temp 0)
with the ontology rendered into the prompt by `schemaForPrompt()`, and asked to
return JSON:

```json
{"triples": [
  {"subject": "Ned Stark", "subject_type": "Character",
   "relation": "PARENT_OF",
   "object": "Bran Stark", "object_type": "Character",
   "description": "Bran is Ned's son"}
]}
```

The prompt's governing rule is **precision over recall**:

> Emit a triple only when the passage states the fact outright. If you are unsure
> of the relation, the direction, or either name, DROP it. A missing fact is fine;
> a wrong fact is not.

That asymmetry is right for a graph. A missing edge means one question goes
unanswered. A *wrong* edge silently corrupts every path query that routes through
it — and you won't notice, because the answer will look perfectly reasonable.

The prompt carries specific hard-won guards, each targeting a real failure mode:

- **Named entities only.** Both endpoints must be proper names. "the deserter", "Drogo's army", "Ned's sister" are dropped — you cannot merge or query a node named "the men".
- **`KILLED` means an actual death in this passage.** Not ordering, plotting, threatening, or attempting one; not a fight the victim survives.
- **`SIBLING_OF` only when the text says brother/sister/twin.** Never inferred from a shared house or a shared scene — otherwise every Stark becomes every other Stark's sibling.
- **No world knowledge.** Only what this passage states.

Two worked examples are included in the prompt, one of which exists specifically to
demonstrate a *negative*: a passage where Ned beheads an unnamed deserter yields
**no** `KILLED` triple, because the victim has no name.

**Then code validates every triple**, because prompts are guidance and validators
are guarantees. Each triple must pass:

1. Non-empty subject and object.
2. `isProperName()` — starts with a capital or digit; not a generic role word (`deserter`, `prisoner`, `wildling`); no possessive-plus-lowercase pattern (`"Ned Stark's sister"`); no descriptor common nouns (`army`, `soldiers`, `mother`). The possessive check is written to spare legitimate names like `King's Landing` and `Night's Watch`, where the word after `'s` is capitalised.
3. `isPlaceholderName()` — rejects `N/A`, `Unknown`, `None`, `nobody`. Models emit these instead of returning an empty list, and they would otherwise become graph nodes.
4. Valid node types and relation type from the enums.
5. `isRelationTypeAllowed()` — direction and endpoint types must match the ontology.

Anything that fails is silently dropped. Each surviving triple is stamped with its
`document_id` and `chunk_id`.

**Result: 2,052 triples.** The distribution:

| Relation | n | | Relation | n |
|---|---:|---|---|---:|
| `SIBLING_OF` | 296 | | `MEMBER_OF_GROUP` | 88 |
| `KILLED` | 240 | | `CAPTURED` | 87 |
| `MEMBER_OF_HOUSE` | 222 | | `BETRAYED` | 60 |
| `PARENT_OF` | 190 | | `LOCATED_AT` | 57 |
| `ALLIED_WITH` | 150 | | `RULES` | 54 |
| `SAVED` | 139 | | `BASTARD_OF` | 24 |
| `MARRIED_TO` | 131 | | `IMPRISONED` | 18 |
| `SWORN_TO` | 100 | | `PARTICIPATED_IN` | 9 |
| `TRAVELED_TO` | 95 | | `CROWNED` | 2 |
| `HOLDS_TITLE` | 90 | | | |

The output is plain JSONL on purpose — you can read it, grep it, and count it
before any database is involved. Getting facts wrong is much cheaper to discover
here than after they are edges in Neo4j.

### 4c. Entity resolution: surface names → canonical entities

**Script:** [`scripts/resolveEntities.ts`](../scripts/resolveEntities.ts) · **Run:** `npm run resolve:graph`

The raw triples refer to the same person many ways: "Ned Stark", "Eddard Stark",
"Lord Eddard Stark". As distinct nodes, Ned's edges are scattered across three
partial copies and every query about him returns a fraction of the truth. Merging
them is what makes the graph a graph rather than a pile of strings.

**Pass 0 — Collect mentions.** Every subject and object across all triples is
gathered into a table of unique surface names, each carrying its frequency and a
tally of the node types it was seen as. The type majority is a deterministic
fallback for when the LLM is unsure later.

**Pass 1 — LLM canonicalisation.** Names are batched 60 at a time (4 batches in
parallel), and for each the model decides three things:

- `canonical` — the one true name. Honorifics stripped: `"King Robert Baratheon" → "Robert Baratheon"`, `"Ser Jaime Lannister" → "Jaime Lannister"`, `"The Imp" → "Tyrion Lannister"`. **All aliases of one entity must return the same canonical string.**
- `type` — one of the six, correcting obvious mislabels ("The Mountain" is a Character, not a Title).
- `keep` — `false` for things that aren't real entities: descriptive phrases, unnamed groups ("Men who captured Jaime"), generic references. A second net under the extractor's filters.

This step needs an LLM rather than string matching, because knowing that "Ned" and
"Eddard" are the same man is domain knowledge, not string similarity. ("Jon Snow"
and "Jon Arryn" are string-similar and *different people*.)

A `MANUAL_ALIAS_OVERRIDES` map handles known model errors — e.g. "Halfhand"
forced to Qhorin Halfhand, which the model otherwise merges into Jon Snow.

**Pass 2 — Consolidation.** Batches are independent, so batch 1 may canonicalise to
"Drogo" while batch 4 says "Khal Drogo". A second pass groups the first-pass
entities **by type** and asks the model to merge the survivors, with strict
anti-merge rules:

> Do NOT merge distinct entities that merely share a word. "King" vs "Hand of the
> King" vs "King in the North" are DIFFERENT titles. "Jon Snow" vs "Jon Arryn" are
> DIFFERENT people. "House Stark" vs "House Karstark" are DIFFERENT houses.

Each merge group elects a winner (the one matching the chosen canonical, else the
most-mentioned); losers hand over their aliases and mention counts and are recorded
in an id-remap. Doing this per type is what keeps it tractable — the model
compares 182 characters against each other, never a character against a location.

**Pass 3 — Rewrite.** Every triple is rewritten to canonical ids
(`character:ned-stark`, from a slug of the canonical name). Triples are dropped if
either endpoint was pruned or unresolved, or if the merge turned them into a
self-loop (an alias related to itself).

**Result:** 2,052 triples → **275 canonical entities** and **1,915 resolved
triples** (137 dropped).

| Type | Count |
|---|---:|
| Character | 182 |
| Location | 34 |
| Group | 21 |
| House | 19 |
| Title | 15 |
| Event | 4 |

### 4d. Graph modelling: loading into Neo4j

**Script:** [`scripts/buildGraph.ts`](../scripts/buildGraph.ts) · **Run:** `npm run build:graph` · **Store:** Neo4j Aura

**Edge aggregation happens first.** The 1,915 resolved triples collapse to
**1,172 unique edges**, keyed by `(subject_id, relation, object_id)`. Duplicates
are not discarded — they are *merged into provenance*:

```ts
{ subject_id, relation, object_id,
  chunk_ids:    ["s01e09_0004", "s01e10_0002"],  // every chunk that stated it
  episodes:     ["s01e09", "s01e10"],
  descriptions: ["Ilyn Payne beheads Ned Stark on Joffrey's order"],
  count: 2 }                                      // how many times it was stated
```

So an edge asserted across five episodes becomes one edge remembering all five
sources. `count` doubles as a soft confidence signal: a fact stated once is more
likely an extraction error than a fact stated repeatedly. **This is what lets the
graph cite its sources**, and it is why graph answers can be checked against the
same `chunk_id`s vector RAG quotes.

Three drop counters are tracked and printed during aggregation — type violations,
self-loops, unknown ids — so a bad extraction run shows up as a number rather than
silently degrading the graph.

**The node model** gives each entity two labels:

```cypher
MERGE (n:Character {id: row.id})
SET n:Entity, n.name = row.name, n.type = 'Character',
    n.aliases = row.aliases, n.mentions = row.mentions
```

Every node carries **its specific type label AND a shared `:Entity` label**. This
dual labelling is what makes queries writable. Type-specific queries use the
specific label (`MATCH (h:House)`), while anything that must work across types —
entity lookup, shortest paths between a Character and a House — uses `:Entity`:

```cypher
MATCH p = shortestPath((a:Entity {name:"Jon Snow"})-[*..6]-(b:Entity {name:"Tywin Lannister"}))
```

Without `:Entity`, that path query would have to enumerate all six labels at both
ends. With it, the model writing Cypher has one simple, reliable pattern.

**Indexes and constraints:**

- A uniqueness constraint on `id` per node type (which also creates a backing index, so `MATCH (n:Character {id: ...})` is a lookup, not a scan).
- A **full-text index `entityNames` over `name` and `aliases`** — this is what powers entity linking at query time. Indexing aliases too means a question saying "Ned" finds `character:ned-stark` even though its canonical name is different.

Loading is batched at 500 rows per statement and uses `MERGE` throughout, so it is
idempotent. The default is to wipe the database first; `--no-reset` merges instead.

**Final graph: 275 nodes, 1,172 edges across 19 relation types.**

### 4e. Graph RAG: answering a question

**Library:** [`src/lib/graphRag.ts`](../src/lib/graphRag.ts) · **Run:** `npm run ask:graph -- "..." [--show-cypher]`

```mermaid
flowchart TD
    Q["Question"] --> L["1. Entity linking<br/>LLM mentions → fulltext index"]
    L --> C["2. Text-to-Cypher<br/>LLM writes ONE read-only query"]
    C --> G{"3. Read-only<br/>guard"}
    G -->|fails| REF["Refuse"]
    G -->|passes| R["Execute"]
    R -->|error| SR["Self-repair<br/>feed error back, max 3"]
    SR --> C
    R -->|rows| A["4. Grounded answer<br/>+ chunk_id citations"]
```

**Step 1 — Entity linking.** The LLM pulls named entities out of the question
(`{"mentions": ["Jon Snow", "Tywin Lannister"]}`). Each mention is Lucene-escaped
and looked up in the `entityNames` full-text index, taking the single best match:

```cypher
CALL db.index.fulltext.queryNodes('entityNames', $q) YIELD node, score
RETURN node.id, node.name, node.type, score ORDER BY score DESC LIMIT 1
```

This resolves the user's wording to the graph's *exact canonical names*. It is the
bridge between how people ask and how the graph stores — the same problem query
expansion solves on the vector side, handled here by the alias index.

**Step 2 — Text-to-Cypher.** The LLM is asked for exactly one read-only Cypher
query. Its prompt contains the full ontology (from the same `schemaForPrompt()` the
extractor used) plus the linked entities' exact names, so it never has to guess a
name or a relation type. Several rules in it are lessons from observed failures:

- For "how are X and Y connected", **return the whole path**, not the endpoints: `RETURN [n IN nodes(p) | n.name] AS chain, relationships(p) AS rels`. Returning just the endpoints echoes the question back.
- To cite sources, **bind the relationship to a variable and return the variable itself** (`MATCH (a)-[r:KILLED]->(b) RETURN b.name, r`) — provenance is then extracted automatically from its properties. Never reference a relationship *type* as if it were a variable.
- Use `count()`/`collect()` for "how many"/"list all".
- Always `LIMIT` (≤100) unless counting.

**Step 3 — Guard and self-repair.** Before execution, a regex rejects anything
containing `CREATE|MERGE|SET|DELETE|REMOVE|DROP|DETACH|FOREACH|LOAD`, or `CALL {`,
`CALL db`, `CALL apoc`. A non-read-only query is refused outright, not repaired —
the model is writing queries from untrusted natural language against a live
database, and the guard is code, not a prompt instruction.

If execution *errors*, the query and its Neo4j error message are fed back to the
model to try again, up to **3 attempts**. Syntax errors and wrong property names
are exactly the kind of mistake an LLM fixes reliably when shown the error, so
this recovers most first-attempt failures for free.

**Step 4 — Grounded answer.** Result rows are serialised (Neo4j integers → JS
numbers, nodes → names, relationships → `[KILLED: description]`, paths → `A -> B
-> C`), and answered from *only* those rows. In parallel, `fetchSubgraph()` pulls
an 80-edge neighbourhood around the linked entities for the UI visualisation —
seeded on linked nodes so it is populated even for count queries that return a
single scalar.

### Where graph RAG breaks down

The mirror image of the vector system's weakness. The graph knows *that* Tyrion
killed Tywin — it has no idea *why*. Motivation, theme, atmosphere, and how a
relationship evolves are not edges. Ask "What does Melisandre mean when she says
'the night is dark and full of terrors'?" and there is simply no traversal that
answers it. The eval below shows this cost precisely.

---

## 5. Hybrid RAG

**Library:** [`src/lib/hybridRag.ts`](../src/lib/hybridRag.ts) · **Run:** `npm run ask:hybrid -- "..."`

The two systems have complementary blind spots, so the hybrid runs **both
retrievers in parallel** and answers from the union:

```ts
const [graph, vector] = await Promise.all([
  retrieveGraph(question, model),   // linked entities → Cypher → rows
  retrieveContext(question),        // expanded query → rerank → top-10 chunks
]);
```

Both `retrieveGraph` and `retrieveContext` are **retrieval-only exports** — they
stop before answer synthesis. That refactor is what makes hybrid cheap: it reuses
the exact same retrieval code the standalone systems use, so there is no third
implementation to keep in sync, and any tuning improves all three.

The two results are concatenated into one labelled context:

```
GRAPH FACTS (structured relationships):
chain=["Jon Snow","Ned Stark","Catelyn Stark",...]  rels=[...]

TEXT PASSAGES (episode synopses):
[Chunk 1] document_id: s01e09  chunk_id: s01e09_0004 ...
```

And the answer prompt states an explicit **precedence rule**:

> - Use GRAPH FACTS as the backbone for relationships, counts, paths and "list all" answers — they are complete and structured where passages are not.
> - Use TEXT PASSAGES to add narrative detail, context, and to fill gaps the graph is missing.
> - **If the two conflict on a relationship/count, trust the GRAPH FACTS.**

That last line matters. Given two sources, an LLM tends to average or hedge. Here
the tie-break is explicit and follows from how the data was built: the graph
aggregated *every* mention of a fact across the whole corpus, while the passages
are ten similarity-ranked excerpts. On a count or a path, the graph is simply
better evidence.

The hybrid returns both evidence sets — graph `chunk_id`s and vector snippets — so
its answers are auditable from both sides.

---

## 6. Evaluation

**Judge:** [`src/lib/evaluator.ts`](../src/lib/evaluator.ts) · **Runner:** [`scripts/batchEval.ts`](../scripts/batchEval.ts) · **Run:** `npm run eval`

### The question set

`data/eval/questions.json` holds **16 hand-authored gold questions**, each tagged
with a category and a note on why it is hard. They are chosen to span the full
range from "graph should dominate" to "graph should lose":

| Category | n | Example |
|---|---:|---|
| aggregation | 3 | *List every character Arya Stark kills.* |
| path | 2 | *How is Jon Snow connected to Tywin Lannister?* |
| structural-join | 2 | *Which characters betrayed someone they were sworn to?* |
| multihop | 2 | *Who killed Tywin Lannister, and how is that killer related to Cersei?* |
| descriptive | 2 | *Describe how the Battle of Blackwater unfolds.* |
| count | 1 | *How many named characters belong to House Lannister?* |
| multi-relation | 1 | *What is the full relationship between Petyr Baelish and Lysa Arryn?* |
| motivation | 1 | *Why does Tyrion Lannister kill his father Tywin?* |
| thematic | 1 | *What does Melisandre mean when she says 'the night is dark and full of terrors'?* |
| nuance | 1 | *How does Arya's relationship with the Hound change as they travel together?* |

Including the narrative categories is what makes this an honest benchmark rather
than a demo. A question set of nothing but paths and counts would "prove" the graph
wins, by construction.

### The rubric

Each question runs through all three systems (in parallel), and a `gpt-4o-mini`
judge scores each system on **5 dimensions, 0–2 each, max 10**:

| Dimension | Question it asks |
|---|---|
| `relevance` | Does it directly answer the question? |
| `constraint_handling` | Does it respect explicit constraints ("list every", "how many", "shortest path")? |
| `evidence_grounding` | Are the claims supported by the displayed evidence? |
| `reasoning_transparency` | Is the basis of the result inspectable? |
| `hallucination_resistance` | Does it avoid claims beyond the displayed evidence? |

The single most important instruction to the judge:

> Judge ONLY from the user question, displayed answer text, and displayed evidence
> in the input JSON. Do not use outside knowledge. **Do not infer that hidden
> retrieval, hidden graph data, or unstated evidence exists.**

The judge sees only what a user would see. It cannot credit a system for being
right in a way the user couldn't verify. Scores are returned via the Responses API
with a **strict `json_schema`** constraining each dimension to `enum: [0,1,2]`, so
the grades are typed data, not parsed prose — and `validateScores()` re-checks
them in code anyway. Output is a scoreboard plus `data/eval/results.csv`.

### The results

From the committed `data/eval/results.csv` (all 16 questions):

| System | Average / 10 |
|---|---|
| Vector RAG | **6.50** |
| Graph RAG | **4.56** |
| Hybrid RAG | **9.31** |

Wins: Hybrid outright 5, ties involving Hybrid 9, Vector outright 1, Graph outright 0.

Per-question scores tell the real story:

| Category | Vector | Graph | Hybrid |
|---|---:|---:|---:|
| path | 0 | **10** | 10 |
| aggregation | 5 | **10** | 10 |
| structural-join | 5 | **10** | 10 |
| count | 0 | **6** | 8 |
| path | 3 | **8** | 8 |
| multihop | **10** | 0 | 10 |
| multihop | **10** | 0 | 10 |
| motivation | **10** | 0 | 10 |
| thematic | **10** | 0 | 10 |
| descriptive | **8** | 0 | 10 |
| structural-join | **9** | 0 | 9 |
| multi-relation | 5 | 3 | **10** |
| descriptive | 5 | 5 | **10** |
| nuance | 8 | 6 | **10** |
| aggregation | **10** | 9 | 9 |
| aggregation | 6 | 6 | 5 |

Three findings worth stating plainly:

**1. The hypothesis held on structure.** On `path`, Vector scores **0** — it
literally answers "I cannot answer from the provided context" — while Graph scores
**10**. Same on `count`: 0 vs 6. These aren't marginal gains; they are questions
one architecture can answer and the other structurally cannot.

**2. Graph's 4.56 average is lower than Vector's 6.50, and that is not a bug.**
Graph scores **0** on six questions — every `motivation`, `thematic`, and
`descriptive` question, plus two `multihop` ones. When a question has no traversal
that answers it, Graph RAG produces nothing at all. It is a specialist: superb
inside its competence, useless outside it. Averaging across a deliberately mixed
question set exposes that honestly. A benchmark showing Graph winning on average
would mostly be evidence of a rigged question set.

**3. Hybrid gets the best of both, and this is the headline.** 9.31/10, never
scoring 0, winning or tying 14 of 16. Look down the Hybrid column: wherever Graph
scores 0, Hybrid tracks Vector; wherever Vector scores 0, Hybrid tracks Graph. And
on `multi-relation` (V=5, G=3, H=10) and `descriptive` (V=5, G=5, H=10) it beats
*both* — the graph supplies the relationship skeleton, the passages supply the
narrative flesh, and the combination is worth more than either half.

The one case where Hybrid loses slightly (aggregation, H=5 vs V=6 and G=6) is the
known tension: the extra context occasionally dilutes a clean answer.

**A design tension the judge exposed.** On the `count` question, Graph gives the
right number but scores only 6 — because a bare `count(*)` result has no per-item
evidence to display, and the rubric penalises `evidence_grounding` and
`reasoning_transparency` for it. Being correct is not the same as being *visibly*
correct. If graph queries returned `collect(name)` alongside `count(*)`, they would
score higher for the same underlying truth.

---

## 7. Running It

```bash
# Vector side
npm run build:chunks        # synopsis txt  -> 851 chunks
npm run build:vector        # chunks        -> meta.json + embeddings.bin
npm run build:pipeline      # both of the above

# Graph side (needs a running Neo4j + OPENAI_API_KEY)
npm run extract:graph       # chunks        -> 2,052 triples      (851 LLM calls)
npm run resolve:graph       # triples       -> 275 entities + 1,915 resolved triples
npm run build:graph         # resolved      -> Neo4j (275 nodes, 1,172 edges)

# Ask
npm run ask        -- "Who killed Ned Stark?"
npm run ask:graph  -- "List every character Arya Stark kills." --show-cypher
npm run ask:hybrid -- "How is Jon Snow connected to Tywin Lannister?"

# Compare + score
npm run compare             # all three, side by side, on the gold questions
npm run eval                # + LLM judge -> scoreboard + data/eval/results.csv

# Web UI
npm run dev                 # http://localhost:3000
```

Each build stage writes an inspectable file and prints a summary, and every stage
has a `show` subcommand (`npm run extract:graph -- show`) that re-summarises
existing output without recomputing. Cheap first looks are supported throughout:
`--limit 5` on extraction, `--limit 3` on eval.

**Environment** (`.env.local`): `OPENAI_API_KEY`, `OPENAI_MODEL`, and `NEO4J_URI`,
`NEO4J_USERNAME`, `NEO4J_PASSWORD`, `NEO4J_DB_NAME`.

---

## 8. Design Decisions, Collected

| Decision | Why |
|---|---|
| Sentence-aligned chunks, not character cuts | Half-sentences muddy embeddings and break triple extraction |
| 150-char overlap | Facts straddle chunk boundaries; pronouns need their antecedent |
| Embed `title + text` | Titles name entities — free semantic signal |
| Split `meta.json` / `embeddings.bin` | Zero-copy `Float32Array` views; no JSON parse of 1.3M floats |
| Brute-force cosine over 851 vectors | Corpus is tiny; ANN would cost recall to buy unneeded speed |
| Hybrid rerank (0.62/0.25/0.13) | Embeddings are loose on exact names; lexical + cue correct without overriding |
| Query expansion dictionary | Users type "Ned"; the corpus says "Eddard Stark" |
| "No prior knowledge" in every answer prompt | GoT is in the training data; without it you benchmark memory, not retrieval |
| Closed ontology in one file | Open extraction yields `KILLED`/`SLEW`/`MURDERED` — unqueryable, unmergeable |
| Precision over recall in extraction | A missing edge costs one answer; a wrong edge silently corrupts every path through it |
| Code validation after the LLM prompt | Prompts are guidance; validators are guarantees |
| Triples to JSONL before Neo4j | Bad facts are far cheaper to find in a file than in a database |
| Two-pass entity resolution | Independent batches disagree ("Drogo" vs "Khal Drogo"); pass 2 reconciles |
| Per-type consolidation | Keeps the merge tractable and prevents cross-type nonsense |
| Dual node labels (`:Character` + `:Entity`) | Type queries stay precise; path queries stay writable |
| Full-text index over name **and** aliases | "Ned" must find `character:ned-stark` |
| Aggregate edges with `chunk_ids`/`count` | Gives the graph citable provenance and a confidence signal |
| Read-only guard in code, not prompt | LLM-authored queries from untrusted text hit a live database |
| Self-repair loop (3 attempts) | LLMs reliably fix Cypher errors when shown the error |
| Retrieval-only exports | Hybrid reuses the real retrievers; no third implementation to drift |
| Explicit "trust GRAPH FACTS on conflict" | Otherwise the model hedges between two sources |
| Narrative questions kept in the eval set | Omitting them would rig the benchmark toward the graph |
| Judge sees only displayed evidence | Correct-but-unverifiable should not score as correct |
| Strict `json_schema` for scores | Grades are typed data, not parsed prose |
