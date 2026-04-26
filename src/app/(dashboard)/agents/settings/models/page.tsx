import { Badge } from '@/components/ui/badge'

const PROVIDERS = [
  {
    name: 'Anthropic',
    key: 'ANTHROPIC',
    envVar: 'ANTHROPIC_API_KEY',
    models: [
      { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', tier: 'Recommended', inputPer1M: '$3.00', outputPer1M: '$15.00' },
      { id: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5', tier: 'Fast', inputPer1M: '$1.00', outputPer1M: '$5.00' },
      { id: 'claude-opus-4-7', label: 'Claude Opus 4.7', tier: 'Most Capable', inputPer1M: '$15.00', outputPer1M: '$75.00' },
    ],
  },
  {
    name: 'OpenAI',
    key: 'OPENAI',
    envVar: 'OPENAI_API_KEY',
    models: [
      { id: 'gpt-4.1', label: 'GPT-4.1', tier: 'Recommended', inputPer1M: '$2.00', outputPer1M: '$8.00' },
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 Mini', tier: 'Fast', inputPer1M: '$0.40', outputPer1M: '$1.60' },
      { id: 'gpt-4o', label: 'GPT-4o', tier: 'Capable', inputPer1M: '$2.50', outputPer1M: '$10.00' },
      { id: 'gpt-4o-mini', label: 'GPT-4o Mini', tier: 'Fast', inputPer1M: '$0.15', outputPer1M: '$0.60' },
      { id: 'o3-mini', label: 'o3-mini', tier: 'Reasoning', inputPer1M: '$1.10', outputPer1M: '$4.40' },
    ],
  },
  {
    name: 'OpenRouter',
    key: 'OPENROUTER',
    envVar: 'OPENROUTER_API_KEY',
    models: [
      { id: 'anthropic/claude-sonnet-4', label: 'Claude Sonnet 4', tier: 'Anthropic', inputPer1M: '$3.00', outputPer1M: '$15.00' },
      { id: 'anthropic/claude-haiku-4', label: 'Claude Haiku 4', tier: 'Anthropic', inputPer1M: '$1.00', outputPer1M: '$5.00' },
      { id: 'openai/gpt-4o', label: 'GPT-4o', tier: 'OpenAI', inputPer1M: '$2.50', outputPer1M: '$10.00' },
      { id: 'openai/gpt-4.1', label: 'GPT-4.1', tier: 'OpenAI', inputPer1M: '$2.00', outputPer1M: '$8.00' },
      { id: 'google/gemini-2.5-pro', label: 'Gemini 2.5 Pro', tier: 'Google', inputPer1M: '$1.25', outputPer1M: '$10.00' },
      { id: 'google/gemini-2.0-flash', label: 'Gemini 2.0 Flash', tier: 'Google', inputPer1M: '$0.10', outputPer1M: '$0.40' },
      { id: 'meta-llama/llama-4-maverick', label: 'Llama 4 Maverick', tier: 'Meta', inputPer1M: '$0.20', outputPer1M: '$0.60' },
    ],
  },
]

const TIER_COLORS: Record<string, string> = {
  Recommended: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300',
  Fast: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300',
  'Most Capable': 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-300',
  Capable: 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-300',
  Reasoning: 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-300',
}

export default function ModelsPage() {
  return (
    <div className="p-6 space-y-8 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold">Models</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Available LLM providers and models. Configure API keys in{' '}
          <a href="/agents/settings/api-keys" className="underline">API Keys</a>.
        </p>
      </div>

      {PROVIDERS.map((provider) => (
        <section key={provider.key} className="space-y-3">
          <div className="flex items-center gap-3">
            <h2 className="text-lg font-semibold">{provider.name}</h2>
            <code className="text-xs bg-muted px-2 py-0.5 rounded">{provider.envVar}</code>
          </div>

          <div className="border rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-muted/50">
                <tr>
                  <th className="text-left px-4 py-2 font-medium">Model</th>
                  <th className="text-left px-4 py-2 font-medium">ID</th>
                  <th className="text-right px-4 py-2 font-medium">Input / 1M</th>
                  <th className="text-right px-4 py-2 font-medium">Output / 1M</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {provider.models.map((model) => (
                  <tr key={model.id} className="hover:bg-muted/30">
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <span>{model.label}</span>
                        {TIER_COLORS[model.tier] ? (
                          <span className={`text-xs px-1.5 py-0.5 rounded font-medium ${TIER_COLORS[model.tier]}`}>
                            {model.tier}
                          </span>
                        ) : (
                          <Badge variant="outline" className="text-xs">{model.tier}</Badge>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <code className="text-xs text-muted-foreground">{model.id}</code>
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{model.inputPer1M}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{model.outputPer1M}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      <p className="text-xs text-muted-foreground">
        Prices are approximate and may not reflect current provider pricing. Cached-token discounts apply where supported.
      </p>
    </div>
  )
}
