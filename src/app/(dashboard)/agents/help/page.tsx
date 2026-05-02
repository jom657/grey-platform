import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Card } from '@/components/ui/card'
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
  HelpCircle,
  Sparkles,
} from 'lucide-react'

function Section({
  icon: Icon,
  title,
  children,
}: {
  icon: React.ElementType
  title: string
  children: React.ReactNode
}) {
  return (
    <section className="space-y-5">
      <div className="flex items-center gap-3 pb-3 border-b border-border/60">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shadow-sm shrink-0">
          <Icon className="h-[17px] w-[17px]" strokeWidth={2} />
        </div>
        <h2 className="text-[18px] font-semibold tracking-tight">{title}</h2>
      </div>
      {children}
    </section>
  )
}

function RecipeStep({
  n,
  title,
  children,
}: {
  n: number
  title: string
  children: React.ReactNode
}) {
  return (
    <div className="rounded-xl border border-border/60 bg-card/40 p-4 space-y-2">
      <div className="flex items-center gap-2.5">
        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary/15 text-primary text-[11px] font-semibold tabular-nums ring-1 ring-inset ring-primary/25">
          {n}
        </span>
        <h3 className="text-sm font-semibold tracking-tight">{title}</h3>
      </div>
      <div className="pl-8 text-[13px] text-muted-foreground space-y-2 leading-relaxed">
        {children}
      </div>
    </div>
  )
}

function Tip({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex gap-3 p-3.5 rounded-xl border border-accent/20 bg-accent/[0.06]">
      <Lightbulb className="h-4 w-4 text-accent mt-0.5 shrink-0" />
      <p className="text-sm text-foreground/85 leading-relaxed">{children}</p>
    </div>
  )
}

function Warning({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex gap-3 p-3.5 rounded-xl border border-amber-500/25 bg-amber-500/[0.06]">
      <AlertTriangle className="h-4 w-4 text-amber-500 mt-0.5 shrink-0" />
      <p className="text-sm text-foreground/85 leading-relaxed">{children}</p>
    </div>
  )
}

function Do({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex gap-2.5 items-start">
      <CheckCircle2 className="h-4 w-4 text-emerald-500 mt-0.5 shrink-0" />
      <p className="text-sm text-foreground/85 leading-relaxed">{children}</p>
    </div>
  )
}

function Dont({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex gap-2.5 items-start">
      <AlertTriangle className="h-4 w-4 text-rose-500 mt-0.5 shrink-0" />
      <p className="text-sm text-foreground/85 leading-relaxed">{children}</p>
    </div>
  )
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-4">
      <div className="flex flex-col items-center">
        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/12 text-primary ring-1 ring-inset ring-primary/25 text-xs font-bold shrink-0">
          {n}
        </div>
        <div className="w-px flex-1 bg-border/70 mt-2" />
      </div>
      <div className="pb-6 flex-1 min-w-0">
        <p className="font-semibold text-foreground mb-1">{title}</p>
        <div className="text-sm text-muted-foreground space-y-1 leading-relaxed">{children}</div>
      </div>
    </div>
  )
}

function MemoryBadge({ type, color }: { type: string; color: string }) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold ring-1 ring-inset ${color}`}>
      {type}
    </span>
  )
}

export default function HelpPage() {
  return (
    <div className="mx-auto w-full max-w-[1100px] p-4 sm:p-6 lg:p-8 space-y-10 sm:space-y-12">
      {/* Header */}
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-4 min-w-0">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shadow-sm shrink-0">
            <HelpCircle className="h-[19px] w-[19px]" strokeWidth={2} />
          </div>
          <div className="min-w-0 space-y-1.5">
            <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90">
              <Sparkles className="h-3 w-3 text-primary" />
              <span>AI Agents · Documentation</span>
            </p>
            <h1 className="text-[24px] sm:text-[28px] lg:text-[30px] font-bold tracking-tight leading-tight">
              User Guide
            </h1>
            <p className="text-sm text-muted-foreground max-w-prose">
              Everything you need to know to create, train, and get the best results from your AI agents.
            </p>
          </div>
        </div>
      </div>

      {/* What is this? */}
      <Section icon={Bot} title="What is the Agents Tab?">
        <p className="text-sm text-muted-foreground leading-relaxed">
          The Agents tab is your <strong className="text-foreground">AI team</strong>. You can create AI assistants trained specifically for each of your clients.
          Unlike ChatGPT where you start from scratch every time, these agents <strong className="text-foreground">remember</strong> your client&apos;s brand,
          <strong className="text-foreground"> learn</strong> from every conversation automatically, and <strong className="text-foreground">know</strong> your client&apos;s documents and reference materials.
        </p>
        <p className="text-sm text-muted-foreground leading-relaxed">
          Think of it like hiring a virtual content writer who has read every brief, knows the brand inside out,
          and gets smarter the more you work with them.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-2">
          {[
            { icon: Users, label: 'One client', sub: 'Multiple agents per account' },
            { icon: Brain, label: 'Gets smarter', sub: 'Learns from every chat' },
            { icon: BookOpen, label: 'Reads your docs', sub: 'Briefs, guidelines, references' },
          ].map(({ icon: Icon, label, sub }) => (
            <Card key={label} className="!py-0">
              <div className="p-4 flex gap-3 items-start">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary ring-1 ring-inset ring-primary/20 shrink-0">
                  <Icon className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-foreground">{label}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{sub}</p>
                </div>
              </div>
            </Card>
          ))}
        </div>
      </Section>

      {/* Concepts */}
      <Section icon={BookOpen} title="Understanding the Key Terms">
        <Accordion type="multiple" className="space-y-2">
          <AccordionItem value="client" className="border border-border/60 bg-card rounded-xl px-4">
            <AccordionTrigger className="text-sm font-semibold hover:no-underline">
              <div className="flex items-center gap-2"><Users className="h-4 w-4 text-primary" /> Client</div>
            </AccordionTrigger>
            <AccordionContent className="text-sm text-muted-foreground space-y-3 pb-4 leading-relaxed">
              <p>A Client is one of your accounts — Jollibee, SM, whoever. Everything you create (agents, documents, memories) is kept completely separate per client.</p>
              <p><strong className="text-foreground">What to fill in when creating a client:</strong></p>
              <ul className="space-y-1 ml-4 list-disc">
                <li><strong className="text-foreground">Name</strong> — the brand name</li>
                <li><strong className="text-foreground">Slug</strong> — a short URL-friendly ID like <code className="bg-muted/70 px-1 rounded font-mono text-[11px]">jollibee-ph</code> (no spaces, lowercase only)</li>
                <li><strong className="text-foreground">Description</strong> — 2–3 sentences about the brand</li>
                <li><strong className="text-foreground">Tone of Voice</strong> — how they communicate (e.g. &ldquo;Fun, energetic, speaks to Filipino families&rdquo;)</li>
                <li><strong className="text-foreground">Target Audience</strong> — who they&apos;re talking to</li>
                <li><strong className="text-foreground">Forbidden Topics</strong> — things the AI must never mention</li>
              </ul>
              <Tip>The more you fill in, the better agents will perform from day one — even before your first conversation.</Tip>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="agent" className="border border-border/60 bg-card rounded-xl px-4">
            <AccordionTrigger className="text-sm font-semibold hover:no-underline">
              <div className="flex items-center gap-2"><Bot className="h-4 w-4 text-primary" /> Agent</div>
            </AccordionTrigger>
            <AccordionContent className="text-sm text-muted-foreground space-y-3 pb-4 leading-relaxed">
              <p>An agent is one specific AI assistant under a client. You can have multiple agents per client, each with a different job.</p>
              <div className="rounded-xl border border-border/60 overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-muted/50">
                    <tr>
                      <th className="text-left p-2.5 font-semibold text-muted-foreground/90 uppercase tracking-wider text-[10px]">Agent Name</th>
                      <th className="text-left p-2.5 font-semibold text-muted-foreground/90 uppercase tracking-wider text-[10px]">Role</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {[['Caption Writer','Writes social media captions'],['Blog Writer','Writes long-form articles'],['Ad Copy','Writes paid ad headlines and body'],['Brand QA','Checks if content follows brand rules']].map(([n,r])=>(
                      <tr key={n}><td className="p-2.5 text-foreground font-medium">{n}</td><td className="p-2.5 text-muted-foreground">{r}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p><strong className="text-foreground">Key settings:</strong></p>
              <ul className="space-y-1 ml-4 list-disc">
                <li><strong className="text-foreground">System Prompt</strong> — your detailed instructions (most important setting — see guide below)</li>
                <li><strong className="text-foreground">Model</strong> — which AI to use. Claude Sonnet = best quality. Claude Haiku = faster and cheaper.</li>
                <li><strong className="text-foreground">Temperature</strong> — how creative (1.0) vs. consistent (0.3). Use 0.7–1.0 for writing tasks.</li>
                <li><strong className="text-foreground">Max Output Tokens</strong> — maximum response length. 1,024 for captions, 4,096 for articles.</li>
                <li><strong className="text-foreground">RAG toggle</strong> — turn ON to let the agent use the knowledge base.</li>
                <li><strong className="text-foreground">Memory toggle</strong> — turn ON to let the agent remember things over time.</li>
              </ul>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="knowledge" className="border border-border/60 bg-card rounded-xl px-4">
            <AccordionTrigger className="text-sm font-semibold hover:no-underline">
              <div className="flex items-center gap-2"><BookOpen className="h-4 w-4 text-primary" /> Knowledge Base</div>
            </AccordionTrigger>
            <AccordionContent className="text-sm text-muted-foreground space-y-3 pb-4 leading-relaxed">
              <p>The Knowledge Base is where you upload reference material. The agent automatically searches these documents when answering — you don&apos;t need to tell it to look, it does it on its own.</p>
              <p><strong className="text-foreground">What to upload:</strong></p>
              <ul className="space-y-1 ml-4 list-disc">
                <li>Brand guidelines PDF</li>
                <li>Campaign briefs</li>
                <li>Product information sheets</li>
                <li>Tone of voice documents</li>
                <li>Past approved content examples</li>
                <li>FAQs and talking points</li>
              </ul>
              <p><strong className="text-foreground">Supported formats:</strong> PDF, Word (DOCX), Excel (XLSX), plain text, web URLs, or paste text directly.</p>
              <Tip>A clean, focused document works better than a long messy file. If you have a 50-page deck with 10 relevant pages, export just those 10 pages and upload that.</Tip>
              <Warning>After uploading, wait for the status to turn <strong className="text-foreground">Ready</strong> (green) before testing. Processing takes 10–60 seconds depending on file size.</Warning>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="memory" className="border border-border/60 bg-card rounded-xl px-4">
            <AccordionTrigger className="text-sm font-semibold hover:no-underline">
              <div className="flex items-center gap-2"><Brain className="h-4 w-4 text-primary" /> Memory</div>
            </AccordionTrigger>
            <AccordionContent className="text-sm text-muted-foreground space-y-3 pb-4 leading-relaxed">
              <p>Memory is what the agent automatically learns about the client from your conversations. After every chat, the AI reviews what was said and saves important things to remember for next time.</p>
              <p><strong className="text-foreground">The five memory types:</strong></p>
              <div className="space-y-2">
                {[
                  { type: 'Preference', color: 'bg-sky-500/12 text-sky-500 ring-sky-500/20', desc: 'Things the client likes or dislikes', ex: '"They prefer bullet points over long paragraphs"' },
                  { type: 'Correction', color: 'bg-amber-500/12 text-amber-500 ring-amber-500/20', desc: 'Something you corrected the AI on', ex: '"Don\'t say \'leverage\' — say \'use\'"' },
                  { type: 'Fact', color: 'bg-emerald-500/12 text-emerald-500 ring-emerald-500/20', desc: 'True facts about the client or brand', ex: '"They launched their loyalty app in 2023"' },
                  { type: 'Style Rule', color: 'bg-primary/12 text-primary ring-primary/20', desc: 'Specific writing rules to always follow', ex: '"Always write product names in ALL CAPS"' },
                  { type: 'Forbidden', color: 'bg-rose-500/12 text-rose-500 ring-rose-500/20', desc: 'Things to never say or do', ex: '"Never mention the word \'cheap\'"' },
                ].map(({ type, color, desc, ex }) => (
                  <div key={type} className="flex gap-3 items-start p-2.5 rounded-xl border border-border/60 bg-muted/30">
                    <MemoryBadge type={type} color={color} />
                    <div>
                      <p className="text-xs font-semibold text-foreground/90">{desc}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">e.g. {ex}</p>
                    </div>
                  </div>
                ))}
              </div>
              <Tip>You can add memories manually before your first conversation. This is the fastest way to give the agent a head start — add 5–10 facts, rules, and preferences you already know about the client.</Tip>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="conversations" className="border border-border/60 bg-card rounded-xl px-4">
            <AccordionTrigger className="text-sm font-semibold hover:no-underline">
              <div className="flex items-center gap-2"><MessageSquare className="h-4 w-4 text-primary" /> Conversations</div>
            </AccordionTrigger>
            <AccordionContent className="text-sm text-muted-foreground space-y-3 pb-4 leading-relaxed">
              <p>Every time you chat with an agent it becomes a saved conversation. All conversations are kept so you can go back to them anytime.</p>
              <ul className="space-y-1 ml-4 list-disc">
                <li>The agent remembers the <strong className="text-foreground">last 20 messages</strong> in a conversation</li>
                <li>After 30 messages, older messages are automatically summarized so nothing is lost</li>
                <li>Start a <strong className="text-foreground">new conversation</strong> for each separate task — don&apos;t mix topics in one long chat</li>
              </ul>
              <Tip>One conversation per task works much better than one long conversation for everything. It keeps the agent focused.</Tip>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="content" className="border border-border/60 bg-card rounded-xl px-4">
            <AccordionTrigger className="text-sm font-semibold hover:no-underline">
              <div className="flex items-center gap-2"><Library className="h-4 w-4 text-primary" /> Content Library</div>
            </AccordionTrigger>
            <AccordionContent className="text-sm text-muted-foreground space-y-3 pb-4 leading-relaxed">
              <p>The Content Library is your archive of finished outputs — polished pieces of content produced by agents and saved for reference or delivery to the client.</p>
              <ul className="space-y-1 ml-4 list-disc">
                <li><strong className="text-foreground">Edit</strong> saved content directly in the app</li>
                <li><strong className="text-foreground">Filter</strong> by content type (captions, articles, ads, etc.)</li>
                <li><strong className="text-foreground">Delete</strong> pieces you no longer need</li>
              </ul>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="skills" className="border border-border/60 bg-card rounded-xl px-4">
            <AccordionTrigger className="text-sm font-semibold hover:no-underline">
              <div className="flex items-center gap-2"><Zap className="h-4 w-4 text-primary" /> Skills</div>
            </AccordionTrigger>
            <AccordionContent className="text-sm text-muted-foreground space-y-3 pb-4 leading-relaxed">
              <p>Skills are specific tasks you can attach to an agent and run on demand — without a full conversation. Think of them as reusable shortcuts.</p>
              <p><strong className="text-foreground">Three types:</strong></p>
              <ul className="list-disc list-inside space-y-1 ml-2">
                <li><strong className="text-foreground">Prompt</strong> — one LLM call. Templated prompt, fills <code className="bg-muted/70 px-1 rounded font-mono text-[11px]">{`{{variable}}`}</code> from inputs.</li>
                <li><strong className="text-foreground">HTTP</strong> — one outbound REST call. URL/headers/body are templated. SSRF-guarded.</li>
                <li><strong className="text-foreground">Chain</strong> — sequence of other skills wired together. Output of step N feeds step N+1 via bindings (<code className="bg-muted/70 px-1 rounded font-mono text-[11px]">$prev</code>, <code className="bg-muted/70 px-1 rounded font-mono text-[11px]">$inputs.field</code>).</li>
              </ul>
              <p>Input fields support typed values: string, number, boolean, <strong className="text-foreground">url</strong> (auto-fetched + cleaned), <strong className="text-foreground">file</strong> (auto-extracted by MIME — PDF, DOCX, XLSX, audio, video).</p>
              <p>Each skill&apos;s edit page has a <strong className="text-foreground">Test Run</strong> panel: auto-form from your input schema, optional saved sample input for one-click reproduction, sync execution with inline result.</p>
              <Tip>Start with simple prompt skills for things you do weekly — rephrasing, summarizing, hashtags. Move to chains when a workflow has multiple steps.</Tip>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </Section>

      {/* Recipe: YouTube → social posts */}
      <Section icon={Lightbulb} title="Recipe: YouTube / video → social posts">
        <p className="text-sm text-muted-foreground leading-relaxed">
          A reference workflow that turns a video file into a polished social post in
          the client&apos;s voice. Builds entirely from the UI — no code.
        </p>

        <div className="space-y-3">
          <RecipeStep n={1} title="Build the transcribe_audio skill">
            <p>Type: <strong className="text-foreground">Prompt</strong>. Add one input variable <code className="bg-muted/70 px-1 rounded font-mono text-[11px]">audio</code> of type <strong className="text-foreground">file</strong> (set Accepted MIME types to <code className="bg-muted/70 px-1 rounded font-mono text-[11px]">audio/*,video/*</code>).</p>
            <p>Prompt template:</p>
            <pre className="p-3 text-xs leading-relaxed whitespace-pre-wrap font-mono bg-muted/30 border border-border/60 rounded-lg">{`Return the following transcript verbatim:

{{audio}}`}</pre>
            <p className="text-[12px] text-muted-foreground/80">
              The executor routes file inputs through Whisper before filling, so <code className="bg-muted/70 px-1 rounded font-mono text-[11px]">{`{{audio}}`}</code> arrives as the transcript text.
            </p>
          </RecipeStep>

          <RecipeStep n={2} title="Build the generate_social_post skill">
            <p>Type: <strong className="text-foreground">Prompt</strong>. Two input variables:</p>
            <ul className="list-disc list-inside ml-2 space-y-0.5">
              <li><code className="bg-muted/70 px-1 rounded font-mono text-[11px]">transcript</code> — string</li>
              <li><code className="bg-muted/70 px-1 rounded font-mono text-[11px]">platform</code> — string (e.g., facebook, instagram, linkedin)</li>
            </ul>
            <p>Prompt template (sketch — adapt to your agency voice):</p>
            <pre className="p-3 text-xs leading-relaxed whitespace-pre-wrap font-mono bg-muted/30 border border-border/60 rounded-lg">{`Write a {{platform}} post (under 280 chars for X, otherwise 1–3 short paragraphs)
based on this transcript. Match the agency's voice: warm, direct, no buzzwords.
End with one clear CTA.

Transcript:
{{transcript}}`}</pre>
          </RecipeStep>

          <RecipeStep n={3} title="Build the youtube_to_social chain">
            <p>Type: <strong className="text-foreground">Chain</strong>. Chain inputs:</p>
            <ul className="list-disc list-inside ml-2 space-y-0.5">
              <li><code className="bg-muted/70 px-1 rounded font-mono text-[11px]">audio</code> — file</li>
              <li><code className="bg-muted/70 px-1 rounded font-mono text-[11px]">platform</code> — string</li>
            </ul>
            <p>Add two steps:</p>
            <ul className="list-disc list-inside ml-2 space-y-0.5">
              <li><strong className="text-foreground">Step 1</strong> — <code className="bg-muted/70 px-1 rounded font-mono text-[11px]">transcribe_audio</code>, binding <code className="bg-muted/70 px-1 rounded font-mono text-[11px]">audio: $inputs.audio</code></li>
              <li><strong className="text-foreground">Step 2</strong> — <code className="bg-muted/70 px-1 rounded font-mono text-[11px]">generate_social_post</code>, bindings <code className="bg-muted/70 px-1 rounded font-mono text-[11px]">transcript: $prev</code> and <code className="bg-muted/70 px-1 rounded font-mono text-[11px]">platform: $inputs.platform</code></li>
            </ul>
          </RecipeStep>

          <RecipeStep n={4} title="Test it">
            <p>On the chain&apos;s edit page, scroll to <strong className="text-foreground">Try it</strong>. Upload a real MP4 / MP3, type the platform, click <strong className="text-foreground">Run test</strong>. The result panel shows both intermediate steps and the final post.</p>
            <p>Click <strong className="text-foreground">Save as sample</strong> so the same inputs reload one-click next time.</p>
          </RecipeStep>

          <RecipeStep n={5} title="Attach to a Content Creator agent">
            <p>Pick (or create) a per-client agent for content work. Open its <strong className="text-foreground">Settings → Skills</strong> and attach <code className="bg-muted/70 px-1 rounded font-mono text-[11px]">youtube_to_social</code>.</p>
            <p>From now on, the agent can call <code className="bg-muted/70 px-1 rounded font-mono text-[11px]">skill__youtube_to_social</code> mid-chat — e.g., &ldquo;turn this week&apos;s podcast clip into a LinkedIn post&rdquo;.</p>
            <Tip>Save approved outputs back to the Content Library (✨ button on the assistant message). Future drafts will reference them automatically via the voice-examples tool.</Tip>
          </RecipeStep>
        </div>
      </Section>

      {/* System prompt guide */}
      <Section icon={Bot} title="How to Write a Good System Prompt">
        <p className="text-sm text-muted-foreground leading-relaxed">The system prompt is the single most important setting. It&apos;s the permanent instruction given to the agent before every conversation. A good system prompt makes the agent feel like a trained team member. A vague one gives you generic output.</p>

        <Card className="!py-0 overflow-hidden">
          <div className="bg-muted/40 border-b border-border/60 px-4 py-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Template</div>
          <pre className="p-4 text-xs leading-relaxed whitespace-pre-wrap font-mono text-foreground/85">{`You are [Name], a [Role] for [Client Name].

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
        </Card>

        <Card className="!py-0 overflow-hidden">
          <div className="bg-muted/40 border-b border-border/60 px-4 py-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Real Example — Caption Writer for a Food Brand</div>
          <pre className="p-4 text-xs leading-relaxed whitespace-pre-wrap font-mono text-foreground/85">{`You are Maya, a Social Media Copywriter for Jollibee Philippines.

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
        </Card>
      </Section>

      {/* Setup steps */}
      <Section icon={CheckCircle2} title="Setting Up Your First Agent (Step by Step)">
        <div className="mt-2">
          <Step n={1} title="Create the Client">
            <p>Go to <strong className="text-foreground">Agents → New Client</strong>. Fill in the name, description, tone of voice, target audience, and forbidden topics. The more you fill in, the better.</p>
          </Step>
          <Step n={2} title="Upload to the Knowledge Base">
            <p>Go to the client page → <strong className="text-foreground">Knowledge</strong> tab. Upload the brand guidelines, campaign briefs, and product info. Wait for status to show <strong className="text-foreground">Ready</strong>.</p>
          </Step>
          <Step n={3} title="Add Starting Memories">
            <p>Go to the client dashboard → <strong className="text-foreground">Memory</strong> section. Manually add 5–10 facts, preferences, and rules you already know. Don&apos;t wait for the AI to figure them out on its own.</p>
          </Step>
          <Step n={4} title="Create an Agent">
            <p>Go to <strong className="text-foreground">New Agent</strong>. Write a detailed system prompt using the template above. Start with <strong className="text-foreground">Claude Sonnet</strong>, temperature <strong className="text-foreground">0.9</strong>, max tokens <strong className="text-foreground">2048</strong>.</p>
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
            <Card key={title} className="!py-0 hover:border-primary/30 transition-colors">
              <div className="flex gap-3 p-4">
                <ChevronRight className="h-4 w-4 text-primary mt-0.5 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-foreground">{title}</p>
                  <p className="text-sm text-muted-foreground mt-0.5 leading-relaxed">{body}</p>
                </div>
              </div>
            </Card>
          ))}
        </div>
      </Section>

      {/* Tips for better output */}
      <Section icon={Lightbulb} title="Tips to Get Better Output">
        <Card className="!py-0 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 border-b border-border/60">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold text-muted-foreground/90 text-[10px] uppercase tracking-wider">Tip</th>
                <th className="text-left px-4 py-2.5 font-semibold text-muted-foreground/90 text-[10px] uppercase tracking-wider">Why it works</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {[
                ['Give context in every message', '"This is for a Ramadan campaign targeting Muslim families" gives the agent what it needs to tailor the output'],
                ['Specify the format explicitly', '"Write 3 bullet points, max 10 words each" removes guesswork and forces the format you want'],
                ['Ask for multiple variations', '"Give me 3 versions" lets you choose the best one rather than going back and forth'],
                ['Paste the actual brief', 'Copy-paste the client brief directly into the chat. The agent reads it and uses it immediately.'],
                ['Tell it who will see this', '"This is for a C-suite presentation" vs "This is for Instagram" changes the tone completely'],
                ['Use follow-up messages', 'If the first output is close but not right, say "Keep the same structure but make it more playful." Faster than starting over.'],
              ].map(([tip, why]) => (
                <tr key={tip} className="hover:bg-muted/30 transition-colors">
                  <td className="px-4 py-3 font-medium align-top text-foreground">{tip}</td>
                  <td className="px-4 py-3 text-muted-foreground leading-relaxed">{why}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </Section>

      {/* Do's and Don'ts */}
      <Section icon={AlertTriangle} title="Common Mistakes to Avoid">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Card className="!py-0">
            <div className="space-y-3 p-5 border-l-2 border-l-emerald-500/40">
              <p className="text-sm font-semibold text-emerald-500 inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4" /> Do this
              </p>
              <Do>Write a detailed, specific system prompt with clear rules</Do>
              <Do>Upload focused, relevant documents to the knowledge base</Do>
              <Do>Create separate agents for separate job types</Do>
              <Do>Correct the agent in the chat when it gets something wrong</Do>
              <Do>Add memories manually before your first conversation</Do>
              <Do>Start a new conversation for each new task</Do>
            </div>
          </Card>
          <Card className="!py-0">
            <div className="space-y-3 p-5 border-l-2 border-l-rose-500/40">
              <p className="text-sm font-semibold text-rose-500 inline-flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4" /> Don&apos;t do this
              </p>
              <Dont>Write a vague system prompt like &ldquo;write good content&rdquo;</Dont>
              <Dont>Upload every file you have — keep the knowledge base focused</Dont>
              <Dont>Use one agent for everything — it becomes mediocre at all tasks</Dont>
              <Dont>Silently fix bad output without telling the agent what was wrong</Dont>
              <Dont>Ignore the memory section — it&apos;s what makes this better than ChatGPT</Dont>
              <Dont>Mix multiple unrelated topics in one long conversation</Dont>
            </div>
          </Card>
        </div>
      </Section>

      {/* Model guide */}
      <Section icon={Zap} title="Which AI Model Should I Use?">
        <Card className="!py-0 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 border-b border-border/60">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold text-muted-foreground/90 text-[10px] uppercase tracking-wider">Model</th>
                <th className="text-left px-4 py-2.5 font-semibold text-muted-foreground/90 text-[10px] uppercase tracking-wider">Best for</th>
                <th className="text-left px-4 py-2.5 font-semibold text-muted-foreground/90 text-[10px] uppercase tracking-wider">Speed</th>
                <th className="text-left px-4 py-2.5 font-semibold text-muted-foreground/90 text-[10px] uppercase tracking-wider">Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {[
                ['Claude Sonnet 4.6', 'Complex writing, strategy, long articles, anything where quality matters most', 'Medium', '$$'],
                ['Claude Haiku 4.5', 'Simple tasks, quick captions, summaries, high-volume repetitive work', 'Fast', '$'],
                ['Claude Opus 4.7', 'The most complex tasks that need the highest quality reasoning', 'Slow', '$$$$'],
                ['GPT-4.1', 'Alternative to Sonnet, good all-around model', 'Medium', '$$'],
                ['GPT-4.1 Mini', 'Alternative to Haiku, fast and affordable', 'Fast', '$'],
              ].map(([model, best, speed, cost]) => (
                <tr key={model} className="hover:bg-muted/30 transition-colors">
                  <td className="px-4 py-3 font-semibold text-foreground">{model}</td>
                  <td className="px-4 py-3 text-muted-foreground leading-relaxed">{best}</td>
                  <td className="px-4 py-3 text-foreground/85">{speed}</td>
                  <td className="px-4 py-3 text-foreground/85 font-mono text-[12px]">{cost}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Tip>When in doubt, start with <strong className="text-foreground">Claude Sonnet 4.6</strong>. Switch to Haiku only if you need faster responses or are running many repetitive tasks.</Tip>
      </Section>
    </div>
  )
}
