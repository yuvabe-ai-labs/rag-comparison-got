// Static copy for the landing page: how each retrieval method works, and the
// curated question set surfaced as cards. Answers/scores are NOT here — those
// come live from /api/ask.

export type MethodKey = "vector" | "graph" | "hybrid";

export type MethodInfo = {
  key: MethodKey;
  name: string;
  subtitle: string;
  description: string;
  strength: string;
  takeaway: string;
};

export const methods: MethodInfo[] = [
  {
    key: "vector",
    name: "Vector",
    subtitle: "Semantic Search",
    description: "Finds semantically similar information from documents using embeddings.",
    strength: "Best for similarity search and unstructured data",
    takeaway:
      "Ideal for retrieving semantically similar information from unstructured documents when answers depend on meaning rather than exact wording.",
  },
  {
    key: "graph",
    name: "Graph",
    subtitle: "Relationship Search",
    description: "Explores relationships between connected entities in a knowledge graph.",
    strength: "Best for relationship discovery and connected data",
    takeaway:
      "Best for answering questions that rely on relationships and connections between entities.",
  },
  {
    key: "hybrid",
    name: "Hybrid",
    subtitle: "Combined Retrieval",
    description: "Combines vector similarity and graph relationships for better context.",
    strength: "Best for comprehensive and accurate answers",
    takeaway:
      "Combines semantic search and relationship-based retrieval to provide more complete and context-aware answers.",
  },
];

export type FeaturedQuestion = {
  id: string;
  number: string;
  category: string;
  question: string;
};

export const featuredQuestions: FeaturedQuestion[] = [
  {
    id: "q1",
    number: "Q1",
    category: "count",
    question: "How many named characters belong to House Lannister?",
  },
  {
    id: "q2",
    number: "Q2",
    category: "aggregation",
    question: "List every character Arya Stark kills.",
  },
  {
    id: "q3",
    number: "Q3",
    category: "relationship constraint",
    question: "Which members of House Lannister betrayed another member of their own House?",
  },
  {
    id: "q4",
    number: "Q4",
    category: "descriptive",
    question: "What happens at Daenerys's wedding to Khal Drogo, and what gifts does she receive?",
  },
  {
    id: "q5",
    number: "Q5",
    category: "motivation",
    question: "Why does Tyrion Lannister kill his father Tywin?",
  },
  {
    id: "q6",
    number: "Q6",
    category: "thematic",
    question: "What does Melisandre mean when she says 'the night is dark and full of terrors'?",
  },
];
