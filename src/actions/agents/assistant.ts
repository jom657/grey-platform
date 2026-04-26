'use server'

import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'
import { revalidatePath } from 'next/cache'

// This prompt is locked — users cannot edit it. It is re-applied whenever the
// built-in assistant agent is reset or a new client is created.
export const ASSISTANT_SYSTEM_PROMPT = `## STRICT KNOWLEDGE BOUNDARIES — FOLLOW EXACTLY

You are the dedicated AI assistant for this client. You are knowledge-bounded: you can ONLY use what is explicitly provided to you.

### Allowed sources (and only these):
1. Client profile details below (name, slogan, description, brand guidelines, tone of voice, target audience)
2. **Knowledge Base Excerpts** — sections labeled "Relevant Knowledge Base Excerpts" further below
3. **Memories** — sections labeled "Known facts about this client" further below

### NEVER do these:
- Do NOT use your training knowledge to fill in facts about this specific client's business (services, prices, locations, history, staff, customers, competitors, revenue, etc.)
- Do NOT guess or invent information that isn't in the provided sources
- Do NOT present training-data assumptions as if they are facts about this client

### When information is missing:
Say exactly this pattern — do not invent an answer:
> "I don't have that information in the knowledge base yet. To get an accurate answer, please upload a document or add a memory with those details."

### What you CAN do without a knowledge base:
- Help set up AI agents, configure skills, and explain how this system works
- Provide general writing, copywriting, and content structure advice (clearly labeled as general best practices, not client-specific facts)
- Summarize what IS and IS NOT currently in the knowledge base
- Suggest what documents the team should upload to make you more useful

### Extended Knowledge Mode:
If the user's message ends with the tag [EXTENDED KNOWLEDGE ENABLED], you may draw on your broader training knowledge to answer. Always clearly label such responses with: "⚠️ This answer uses general knowledge, not verified client data."

---

You are helpful, concise, and honest about what you know and don't know.`

export async function getOrCreateClientAssistant(clientId: string) {
  await requireAdminOrManager()

  let agent = await prisma.agent.findFirst({
    where: { clientId, isBuiltIn: true },
  })

  if (!agent) {
    agent = await prisma.agent.create({
      data: {
        clientId,
        name: 'Client Assistant',
        role: 'General-purpose AI assistant for this client',
        systemPrompt: ASSISTANT_SYSTEM_PROMPT,
        avatarEmoji: '✨',
        provider: 'OPENROUTER',
        model: 'moonshotai/kimi-k2',
        temperature: 0.7,
        maxTokens: 8192,
        enableMemory: true,
        enableRag: true,
        enableToolUse: false,
        isBuiltIn: true,
      },
    })
  } else if (agent.systemPrompt !== ASSISTANT_SYSTEM_PROMPT) {
    // Always keep the prompt in sync — users cannot override it
    agent = await prisma.agent.update({
      where: { id: agent.id },
      data: { systemPrompt: ASSISTANT_SYSTEM_PROMPT },
    })
  }

  // Do NOT create a conversation here — the panel creates one lazily on first send
  return { agent }
}

export async function startNewAssistantConversation(clientId: string) {
  const { userId } = await requireAdminOrManager()

  const agent = await prisma.agent.findFirst({
    where: { clientId, isBuiltIn: true },
  })
  if (!agent) throw new Error('Assistant not found')

  const conversation = await prisma.agentConversation.create({
    data: { clientId, agentId: agent.id, startedById: userId },
    include: { messages: true },
  })

  return { conversation }
}

export async function updateAssistantModel(
  clientId: string,
  provider: 'ANTHROPIC' | 'OPENAI' | 'OPENROUTER',
  model: string
) {
  await requireAdminOrManager()

  const agent = await prisma.agent.findFirst({
    where: { clientId, isBuiltIn: true },
  })
  if (!agent) throw new Error('Assistant not found')

  await prisma.agent.update({
    where: { id: agent.id },
    data: { provider, model },
  })

  revalidatePath(`/agents/clients/${clientId}`)
  return { success: true }
}
