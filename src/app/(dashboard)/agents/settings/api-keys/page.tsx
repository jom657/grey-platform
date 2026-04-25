import { getApiKeys } from '@/actions/agents/api-keys'
import { ApiKeyForm } from '@/components/agents/ApiKeyForm'
import { DeleteApiKeyButton } from '@/components/agents/DeleteApiKeyButton'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

export default async function ApiKeysPage() {
  const keys = await getApiKeys()

  const byProvider = {
    ANTHROPIC: keys.filter((k) => k.provider === 'ANTHROPIC'),
    OPENAI: keys.filter((k) => k.provider === 'OPENAI'),
    OPENROUTER: keys.filter((k) => k.provider === 'OPENROUTER'),
  }

  return (
    <div className="p-6 space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold">AI Provider API Keys</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Keys are encrypted with AES-256-GCM and cannot be read back after saving.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Add New Key</CardTitle>
        </CardHeader>
        <CardContent>
          <ApiKeyForm />
        </CardContent>
      </Card>

      {(['ANTHROPIC', 'OPENAI', 'OPENROUTER'] as const).map((provider) => (
        <div key={provider}>
          <h2 className="text-lg font-semibold mb-2">{provider}</h2>
          {byProvider[provider].length === 0 ? (
            <p className="text-sm text-muted-foreground">No keys configured</p>
          ) : (
            <div className="space-y-2">
              {byProvider[provider].map((key) => (
                <div
                  key={key.id}
                  className="flex items-center justify-between p-3 border rounded-lg"
                >
                  <div>
                    <span className="font-medium text-sm">{key.keyName}</span>
                    <span className="ml-2 text-xs text-muted-foreground font-mono">
                      {key.maskedKey}
                    </span>
                    {key.isDefault && (
                      <Badge className="ml-2" variant="secondary">
                        default
                      </Badge>
                    )}
                  </div>
                  <DeleteApiKeyButton id={key.id} />
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
