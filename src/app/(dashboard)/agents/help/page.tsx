import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import {
  Bot,
  BookOpen,
  Brain,
  Library,
  Zap,
  MessageSquare,
  Users,
  Lightbulb,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
} from 'lucide-react'

function Section({ icon: Icon, title, children }: { icon: React.ElementType; title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-5">
      <div className="flex items-center gap-3 pb-4 border-b border-white/[0.06]">
        <div className="w-8 h-8 rounded-lg border border-white/08 bg-white/[0.04] flex items-center justify-center shrink-0">
          <Icon className="w-4 h-4 text-white/50" />
        </div>
        <h2 className="text-lg font-semibold text-white/90 tracking-tight">{title}</h2>
      </div>
      {children}
    </section>
  )
}

function Tip({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex gap-3 p-3.5 rounded-lg border border-sky-500/15 bg-sky-500/[0.06]">
      <Lightbulb className="w-4 h-4 text-sky-400 mt-0.5 shrink-0" />
      <p className="text-sm text-sky-300/80">{children}</p>
    </div>
  )
}

function Warning({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex gap-3 p-3.5 rounded-lg border border-amber-500/15 bg-amber-500/[0.06]">
      <AlertTriangle className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
      <p className="text-sm text-amber-300/80">{children}</p>
    </div>
  )
}

function Do({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex gap-2.5 items-start">
      <CheckCircle2 className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
      <p className="text-sm text-white/70">{children}</p>
    </div>
  )
}

function Dont({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex gap-2.5 items-start">
      <AlertTriangle className="w-4 h-4 text-red-400 mt-0.5 shrink-0" />
      <p className="text-sm text-white/70">{children}</p>
    </div>
  )
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-4">
      <div className="flex flex-col items-center">
        <div className="w-7 h-7 rounded-full bg-white/[0.08] border border-white/10 text-white/70 flex items-center justify-center text-xs font-bold shrink-0">
          {n}
        </div>
        <div className="w-px flex-1 bg-white/[0.05] mt-2" />
      </div>
      <div className="pb-6 flex-1 min-w-0">
        <p className="font-semibold text-white/85 mb-1">{title}</p>
        <div className="text-sm text-white/45 space-y-1">{children}</div>
      </div>
    </div>
  )
}

function MemoryBadge({ type, color }: { type: string; color: string }) {
  return <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${color}`}>{type}</span>
}

export default function HelpPage() {
  return (
    <div className="p-8 space-y-12 max-w-5xl">

      {/* Header */}
      <div className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight text-white/95">AI Agents — User Guide</h1>
        <p className="text-white/40 text-sm">
          Everything you need to know to create, train, and get the best results from your AI agents.
        </p>
      </div>

      {/* What is this? */}
      <Section icon={Bot} title="What is the Agents Tab?">
        <p className="text-sm text-white/40 leading-relaxed">
          The Agents tab is your <strong>AI team</strong>. You can create AI assistants trained specifically for each of your clients.
          Unlike ChatGPT where you start from scratch every time, these agents <strong>remember</strong> your client&apos;s brand,
          <strong> learn</strong> from every conversation automatically, and <strong>know</strong> your client&apos;s documents and reference materials.
        </p>
        <p className="text-sm text-white/40 leading-relaxed">
          Think of it like hiring a virtual content writer who has read every brief, knows the brand inside out,
          and gets smarter the more you work with them.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-2">
          {[
            { icon: Users, label: 'One client', sub: 'Multiple agents per account' },
            { icon: Brain, label: 'Gets smarter', sub: 'Learns from every chat' },
            { icon: BookOpen, label: 'Reads your docs', sub: 'Briefs, guidelines, references' },
          ].map(({ icon: Icon, label, sub }) => (
            <div key={label} className="rounded-lg border border-white/[0.07] bg-white/[0.025] p-4 flex gap-3 items-start">
              <Icon className="w-4 h-4 text-white/40 mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-medium text-white/80">{label}</p>
                <p className="text-xs text-white/35">{sub}</p>
              </div>
            </div>
          ))}
        </div>
      </Section>

      {/* Concepts */}
      <Section icon={BookOpen} title="Understanding the Key Terms">
        <Accordion type="multiple" className="space-y-2">

          <AccordionItem value="client" className="border border-white/[0.07] bg-white/[0.02] rounded-lg px-4">
            <AccordionTrigger className="text-sm font-semibold hover:no-underline">
              <div className="flex items-center gap-2"><Users className="w-4 h-4 text-white/50" /> Client</div>
            </AccordionTrigger>
            <AccordionContent className="text-sm text-white/40 space-y-3 pb-4">
              <p>A Client is one of your accounts — Jollibee, SM, whoever. Everything you create (agents, documents, memories) is kept completely separate per client.</p>
              <p><strong className="text-white/85">What to fill in when creating a client:</strong></p>
              <ul className="space-y-1 ml-4 list-disc">
                <li><strong className="text-white/85">Name</strong> — the brand name</li>
                <li><strong className="text-white/85">Slug</strong> — a short URL-friendly ID like <code className="bg-white/[0.06] px-1 rounded">jollibee-ph</code> (no spaces, lowercase only)</li>
                <li><strong className="text-white/85">Description</strong> — 2–3 sentences about the brand</li>
                <li><strong className="text-white/85">Tone of Voice</strong> — how they communicate (e.g. &ldquo;Fun, energetic, speaks to Filipino families&rdquo;)</li>
                <li><strong className="text-white/85">Target Audience</strong> — who they&apos;re talking to</li>
                <li><strong className="text-white/85">Forbidden Topics</strong> — things the AI must never mention</li>
              </ul>
              <Tip>The more you fill in, the better agents will perform from day one — even before your first conversation.</Tip>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="agent" className="border border-white/[0.07] bg-white/[0.02] rounded-lg px-4">
            <AccordionTrigger className="text-sm font-semibold hover:no-underline">
              <div className="flex items-center gap-2"><Bot className="w-4 h-4 text-white/50" /> Agent</div>
            </AccordionTrigger>
            <AccordionContent className="text-sm text-white/40 space-y-3 pb-4">
              <p>An agent is one specific AI assistant under a client. You can have multiple agents per client, each with a different job.</p>
              <div className="rounded-lg border border-white/[0.07] overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-white/[0.04]"><tr><th className="text-left p-2 font-medium text-white/50">Agent Name</th><th className="text-left p-2 font-medium text-white/50">Role</th></tr></thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {[['Caption Writer','Writes social media captions'],['Blog Writer','Writes long-form articles'],['Ad Copy','Writes paid ad headlines and body'],['Brand QA','Checks if content follows brand rules']].map(([n,r])=>(
                      <tr key={n}><td className="p-2 text-white/70">{n}</td><td className="p-2 text-white/35">{r}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p><strong className="text-white/85">Key settings:</strong></p>
              <ul className="space-y-1 ml-4 list-disc">
                <li><strong className="text-white/85">System Prompt</strong> — your detailed instructions (most important setting — see guide below)</li>
                <li><strong className="text-white/85">Model</strong> — which AI to use. Claude Sonnet = best quality. Claude Haiku = faster and cheaper.</li>
                <li><strong className="text-white/85">Temperature</strong> — how creative (1.0) vs. consistent (0.3). Use 0.7–1.0 for writing tasks.</li>
                <li><strong className="text-white/85">Max Output Tokens</strong> — maximum response length. 1,024 for captions, 4,096 for articles.</li>
                <li><strong className="text-white/85">RAG toggle</strong> — turn ON to let the agent use the knowledge base.</li>
                <li><strong className="text-white/85">Memory toggle</strong> — turn ON to let the agent remember things over time.</li>
              </ul>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="knowledge" className="border border-white/[0.07] bg-white/[0.02] rounded-lg px-4">
            <AccordionTrigger className="text-sm font-semibold hover:no-underline">
              <div className="flex items-center gap-2"><BookOpen className="w-4 h-4 text-white/50" /> Knowledge Base</div>
            </AccordionTrigger>
            <AccordionContent className="text-sm text-white/40 space-y-3 pb-4">
              <p>The Knowledge Base is where you upload reference material. The agent automatically searches these documents when answering — you don&apos;t need to tell it to look, it does it on its own.</p>
              <p><strong className="text-white/85">What to upload:</strong></p>
              <ul className="space-y-1 ml-4 list-disc">
                <li>Brand guidelines PDF</li>
                <li>Campaign briefs</li>
                <li>Product information sheets</li>
                <li>Tone of voice documents</li>
                <li>Past approved content examples</li>
                <li>FAQs and talking points</li>
              </ul>
              <p><strong className="text-white/85">Supported formats:</strong> PDF, Word (DOCX), Excel (XLSX), plain text, web URLs, or paste text directly.</p>
              <Tip>A clean, focused document works better than a long messy file. If you have a 50-page deck with 10 relevant pages, export just those 10 pages and upload that.</Tip>
              <Warning>After uploading, wait for the status to turn <strong>Ready</strong> (green) before testing. Processing takes 10–60 seconds depending on file size.</Warning>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="memory" className="border border-white/[0.07] bg-white/[0.02] rounded-lg px-4">
            <AccordionTrigger className="text-sm font-semibold hover:no-underline">
              <div className="flex items-center gap-2"><Brain className="w-4 h-4 text-white/50" /> Memory</div>
            </AccordionTrigger>
            <AccordionContent className="text-sm text-white/40 space-y-3 pb-4">
              <p>Memory is what the agent automatically learns about the client from your conversations. After every chat, the AI reviews what was said and saves important things to remember for next time.</p>
              <p><strong className="text-white/85">The five memory types:</strong></p>
              <div className="space-y-2">
                {[
                  { type: 'Preference', color: 'bg-blue-500/10 text-blue-300/80 border border-blue-500/15', desc: 'Things the client likes or dislikes', ex: '"They prefer bullet points over long paragraphs"' },
                  { type: 'Correction', color: 'bg-orange-500/10 text-orange-300/80 border border-orange-500/15', desc: 'Something you corrected the AI on', ex: '"Don\'t say \'leverage\' — say \'use\'"' },
                  { type: 'Fact', color: 'bg-emerald-500/10 text-emerald-300/80 border border-emerald-500/15', desc: 'True facts about the client or brand', ex: '"They launched their loyalty app in 2023"' },
                  { type: 'Style Rule', color: 'bg-violet-500/10 text-violet-300/80 border border-violet-500/15', desc: 'Specific writing rules to always follow', ex: '"Always write product names in ALL CAPS"' },
                  { type: 'Forbidden', color: 'bg-red-500/10 text-red-300/80 border border-red-500/15', desc: 'Things to never say or do', ex: '"Never mention the word \'cheap\'"' },
                ].map(({ type, color, desc, ex }) => (
                  <div key={type} className="flex gap-3 items-start p-2.5 rounded-lg border border-white/[0.06] bg-white/[0.02]">
                    <MemoryBadge type={type} color={color} />
                    <div>
                      <p className="text-xs font-medium text-white/70">{desc}</p>
                      <p className="text-xs text-white/35">e.g. {ex}</p>
                    </div>
                  </div>
                ))}
              </div>
              <Tip>You can add memories manually before your first conversation. This is the fastest way to give the agent a head start — add 5–10 facts, rules, and preferences you already know about the client.</Tip>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="conversations" className="border border-white/[0.07] bg-white/[0.02] rounded-lg px-4">
            <AccordionTrigger className="text-sm font-semibold hover:no-underline">
              <div className="flex items-center gap-2"><MessageSquare className="w-4 h-4 text-white/50" /> Conversations</div>
            </AccordionTrigger>
            <AccordionContent className="text-sm text-white/40 space-y-3 pb-4">
              <p>Every time you chat with an agent it becomes a saved conversation. All conversations are kept so you can go back to them anytime.</p>
              <ul className="space-y-1 ml-4 list-disc">
                <li>The agent remembers the <strong className="text-white/85">last 20 messages</strong> in a conversation</li>
                <li>After 30 messages, older messages are automatically summarized so nothing is lost</li>
                <li>Start a <strong className="text-white/85">new conversation</strong> for each separate task — don&apos;t mix topics in one long chat</li>
              </ul>
              <Tip>One conversation per task works much better than one long conversation for everything. It keeps the agent focused.</Tip>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="content" className="border border-white/[0.07] bg-white/[0.02] rounded-lg px-4">
            <AccordionTrigger className="text-sm font-semibold hover:no-underline">
              <div className="flex items-center gap-2"><Library className="w-4 h-4 text-white/50" /> Content Library</div>
            </AccordionTrigger>
            <AccordionContent className="text-sm text-white/40 space-y-3 pb-4">
              <p>The Content Library is your archive of finished outputs — polished pieces of content produced by agents and saved for reference or delivery to the client.</p>
              <ul className="space-y-1 ml-4 list-disc">
                <li><strong className="text-white/85">Edit</strong> saved content directly in the app</li>
                <li><strong className="text-white/85">Filter</strong> by content type (captions, articles, ads, etc.)</li>
                <li><strong className="text-white/85">Delete</strong> pieces you no longer need</li>
              </ul>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="skills" className="border border-white/[0.07] bg-white/[0.02] rounded-lg px-4">
            <AccordionTrigger className="text-sm font-semibold hover:no-underline">
              <div className="flex items-center gap-2"><Zap className="w-4 h-4 text-white/50" /> Skills</div>
            </AccordionTrigger>
            <AccordionContent className="text-sm text-white/40 space-y-3 pb-4">
              <p>Skills are specific tasks you can attach to an agent and run on demand — without a full conversation. Think of them as reusable shortcuts.</p>
              <p><strong className="text-white/85">Example skill:</strong> &ldquo;Summarize this article in 3 bullets: <code className="bg-white/[0.06] px-1 rounded">{`{{article}}`}</code>&rdquo; — you run it, paste the article, get the summary instantly.</p>
              <p>Skills are created in the <strong className="text-white/85">Skills</strong> tab and can be attached to multiple agents across different clients.</p>
              <Tip>Start with simple prompt-based skills for repetitive tasks you do every week — rephrasing, summarizing, translating tone, generating hashtags.</Tip>
            </AccordionContent>
          </AccordionItem>

        </Accordion>
      </Section>

      {/* System prompt guide */}
      <Section icon={Bot} title="How to Write a Good System Prompt">
        <p className="text-sm text-white/40">The system prompt is the single most important setting. It&apos;s the permanent instruction given to the agent before every conversation. A good system prompt makes the agent feel like a trained team member. A vague one gives you generic output.</p>

        <div className="rounded-lg border border-white/[0.07] overflow-hidden">
          <div className="bg-white/[0.04] px-4 py-2 text-[10px] font-semibold uppercase tracking-wider text-white/35">Template</div>
          <pre className="p-4 text-xs leading-relaxed whitespace-pre-wrap font-mono text-white/60">{`You are [Name], a [Role] for [Client Name].

Your job is to [what you do — be specific].

Always:
- [rule 1]
- [rule 2]

Never:
- [thing to avoid]
- [thing to avoid]

Writing style:
- [tone description]
- [format preferences — length, structure]
- [language notes — English only? Taglish? Formal?]

When given a task, [how to approach it — number of variations, format, etc.]`}</pre>
        </div>

        <div className="rounded-lg border border-white/[0.07] overflow-hidden">
          <div className="bg-white/[0.04] px-4 py-2 text-[10px] font-semibold uppercase tracking-wider text-white/35">Real Example — Caption Writer for a Food Brand</div>
          <pre className="p-4 text-xs leading-relaxed whitespace-pre-wrap font-mono text-white/60">{`You are Maya, a Social Media Copywriter for Jollibee Philippines.

Your job is to write engaging captions for Facebook and Instagram posts
that drive engagement and feel authentically Filipino.

Always:
- Write in a warm, fun, family-friendly tone
- Mix English and Filipino naturally (Taglish is encouraged)
- Include a call to action when appropriate
- Keep Facebook captions under 150 words
- Keep Instagram captions under 100 words

Never:
- Mention McDonald's, KFC, or any competitor
- Use formal or corporate-sounding language
- Use the word "cheap" — use "sulit" or "affordable" instead

Writing style:
- Conversational, like talking to a close friend
- Emojis are okay but keep it to 1–3 per post
- Exclamation points are fine but don't overdo it

When given a brief or photo description, write 3 caption variations
so the team can choose the best one.`}</pre>
        </div>
      </Section>

      {/* Setup steps */}
      <Section icon={CheckCircle2} title="Setting Up Your First Agent (Step by Step)">
        <div className="mt-2">
          <Step n={1} title="Create the Client">
            <p>Go to <strong>Agents → New Client</strong>. Fill in the name, description, tone of voice, target audience, and forbidden topics. The more you fill in, the better.</p>
          </Step>
          <Step n={2} title="Upload to the Knowledge Base">
            <p>Go to the client page → <strong>Knowledge</strong> tab. Upload the brand guidelines, campaign briefs, and product info. Wait for status to show <strong>Ready</strong>.</p>
          </Step>
          <Step n={3} title="Add Starting Memories">
            <p>Go to the client dashboard → <strong>Memory</strong> section. Manually add 5–10 facts, preferences, and rules you already know. Don&apos;t wait for the AI to figure them out on its own.</p>
          </Step>
          <Step n={4} title="Create an Agent">
            <p>Go to <strong>New Agent</strong>. Write a detailed system prompt using the template above. Start with <strong>Claude Sonnet</strong>, temperature <strong>0.9</strong>, max tokens <strong>2048</strong>.</p>
          </Step>
          <Step n={5} title="Test It">
            <p>Open a conversation. Ask for something simple first — one caption, one headline. Check if the tone and format feel right.</p>
          </Step>
          <Step n={6} title="Correct and Improve">
            <p>If something is wrong, tell the agent in the chat: <em>&ldquo;Don&apos;t write it that way — write it like this instead.&rdquo;</em> It will remember your correction for every future conversation.</p>
          </Step>
        </div>
      </Section>

      {/* Training tips */}
      <Section icon={Brain} title="How to Train Your Agent Over Time">
        <div className="space-y-3">
          {[
            { title: 'Always correct in the chat, not just in your head', body: 'If the output is 80% right and you fix it yourself silently, the agent never learns. Tell it what was wrong and how to fix it. That correction becomes a permanent memory.' },
            { title: 'Add memories proactively after client meetings', body: 'After a client review or brand briefing, go to the Memory section and add what you learned manually. Don\'t wait for the AI to figure it out from conversations.' },
            { title: 'Upload new documents as they arrive', body: 'New campaign brief? Upload it. New product launch sheet? Upload it. The knowledge base is only as good as what\'s in it.' },
            { title: 'Use one agent per job type', body: 'A caption writer and a blog writer should be separate agents. Mixing different tasks into one agent makes it confused and mediocre at everything.' },
            { title: 'Review memories monthly', body: 'Go to the Memory section and check for anything outdated — a promotion that ended, an old price, a campaign that\'s over. Disable or delete stale memories.' },
          ].map(({ title, body }) => (
            <div key={title} className="flex gap-3 p-4 rounded-lg border border-white/[0.07] bg-white/[0.02] hover:bg-white/[0.035] transition-colors">
              <ChevronRight className="w-4 h-4 text-white/30 mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-medium text-white/80">{title}</p>
                <p className="text-sm text-white/40 mt-0.5">{body}</p>
              </div>
            </div>
          ))}
        </div>
      </Section>

      {/* Tips for better output */}
      <Section icon={Lightbulb} title="Tips to Get Better Output">
        <div className="rounded-lg border border-white/[0.07] overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-white/[0.04]">
              <tr>
                <th className="text-left px-4 py-2.5 font-medium text-white/45 text-xs uppercase tracking-wider">Tip</th>
                <th className="text-left px-4 py-2.5 font-medium text-white/45 text-xs uppercase tracking-wider">Why it works</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {[
                ['Give context in every message', '"This is for a Ramadan campaign targeting Muslim families" gives the agent what it needs to tailor the output'],
                ['Specify the format explicitly', '"Write 3 bullet points, max 10 words each" removes guesswork and forces the format you want'],
                ['Ask for multiple variations', '"Give me 3 versions" lets you choose the best one rather than going back and forth'],
                ['Paste the actual brief', 'Copy-paste the client brief directly into the chat. The agent reads it and uses it immediately.'],
                ['Tell it who will see this', '"This is for a C-suite presentation" vs "This is for Instagram" changes the tone completely'],
                ['Use follow-up messages', 'If the first output is close but not right, say "Keep the same structure but make it more playful." Faster than starting over.'],
              ].map(([tip, why]) => (
                <tr key={tip} className="hover:bg-white/[0.025] transition-colors">
                  <td className="px-4 py-3 font-medium align-top text-white/75">{tip}</td>
                  <td className="px-4 py-3 text-white/40">{why}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      {/* Do's and Don'ts */}
      <Section icon={AlertTriangle} title="Common Mistakes to Avoid">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-3 p-4 rounded-lg border border-emerald-500/15 bg-emerald-500/[0.03]">
            <p className="text-sm font-semibold text-emerald-400">Do this</p>
            <Do>Write a detailed, specific system prompt with clear rules</Do>
            <Do>Upload focused, relevant documents to the knowledge base</Do>
            <Do>Create separate agents for separate job types</Do>
            <Do>Correct the agent in the chat when it gets something wrong</Do>
            <Do>Add memories manually before your first conversation</Do>
            <Do>Start a new conversation for each new task</Do>
          </div>
          <div className="space-y-3 p-4 rounded-lg border border-red-500/15 bg-red-500/[0.03]">
            <p className="text-sm font-semibold text-red-400">Don&apos;t do this</p>
            <Dont>Write a vague system prompt like &ldquo;write good content&rdquo;</Dont>
            <Dont>Upload every file you have — keep the knowledge base focused</Dont>
            <Dont>Use one agent for everything — it becomes mediocre at all tasks</Dont>
            <Dont>Silently fix bad output without telling the agent what was wrong</Dont>
            <Dont>Ignore the memory section — it&apos;s what makes this better than ChatGPT</Dont>
            <Dont>Mix multiple unrelated topics in one long conversation</Dont>
          </div>
        </div>
      </Section>

      {/* Model guide */}
      <Section icon={Zap} title="Which AI Model Should I Use?">
        <div className="rounded-lg border border-white/[0.07] overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-white/[0.04]">
              <tr>
                <th className="text-left px-4 py-2.5 font-medium text-white/45 text-xs uppercase tracking-wider">Model</th>
                <th className="text-left px-4 py-2.5 font-medium text-white/45 text-xs uppercase tracking-wider">Best for</th>
                <th className="text-left px-4 py-2.5 font-medium text-white/45 text-xs uppercase tracking-wider">Speed</th>
                <th className="text-left px-4 py-2.5 font-medium text-white/45 text-xs uppercase tracking-wider">Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {[
                ['Claude Sonnet 4.6', 'Complex writing, strategy, long articles, anything where quality matters most', 'Medium', '$$'],
                ['Claude Haiku 4.5', 'Simple tasks, quick captions, summaries, high-volume repetitive work', 'Fast', '$'],
                ['Claude Opus 4.7', 'The most complex tasks that need the highest quality reasoning', 'Slow', '$$$$'],
                ['GPT-4.1', 'Alternative to Sonnet, good all-around model', 'Medium', '$$'],
                ['GPT-4.1 Mini', 'Alternative to Haiku, fast and affordable', 'Fast', '$'],
              ].map(([model, best, speed, cost]) => (
                <tr key={model} className="hover:bg-white/[0.025] transition-colors">
                  <td className="px-4 py-3 font-medium text-white/75">{model}</td>
                  <td className="px-4 py-3 text-white/40">{best}</td>
                  <td className="px-4 py-3 text-white/60">{speed}</td>
                  <td className="px-4 py-3 text-white/60">{cost}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Tip>When in doubt, start with <strong>Claude Sonnet 4.6</strong>. Switch to Haiku only if you need faster responses or are running many repetitive tasks.</Tip>
      </Section>

    </div>
  )
}
