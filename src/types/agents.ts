import type {
  Client,
  Agent,
  AgentConversation,
  AgentMessage,
  AgentMemory,
  AgentSkill,
  Skill,
  SkillRun,
  KnowledgeDocument,
  KnowledgeChunk,
  ApiKey,
  ContentOutput,
  AiProvider,
  DocSourceType,
  DocStatus,
  MessageRole,
  MemoryType,
  SkillType,
  RunStatus,
} from '@prisma/client'

export type {
  Client,
  Agent,
  AgentConversation,
  AgentMessage,
  AgentMemory,
  AgentSkill,
  Skill,
  SkillRun,
  KnowledgeDocument,
  KnowledgeChunk,
  ApiKey,
  ContentOutput,
  AiProvider,
  DocSourceType,
  DocStatus,
  MessageRole,
  MemoryType,
  SkillType,
  RunStatus,
}

export type ClientWithStats = Client & {
  _count: { agents: number; documents: number; conversations: number }
  totalTokens: number
  totalCostCents: number
}

export type AgentWithSkills = Agent & {
  skills: (AgentSkill & { skill: Skill })[]
}

export type ConversationWithMessages = AgentConversation & {
  messages: AgentMessage[]
  agent: Agent
  client: Client
}

export type ApiKeyWithMasked = Omit<ApiKey, 'encryptedKey'> & {
  maskedKey: string
}

export type KnowledgeDocumentWithChunkCount = KnowledgeDocument & {
  _count: { chunks: number }
}
