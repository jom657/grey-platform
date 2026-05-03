'use client'

import { useState } from 'react'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { Settings2, Play, Clock, History } from 'lucide-react'

interface Props {
  runsCount: number
  schedulesCount: number
  configure: React.ReactNode
  testRun: React.ReactNode
  schedule: React.ReactNode
  runs: React.ReactNode
}

const TABS = [
  { value: 'configure', label: 'Configure', icon: Settings2 },
  { value: 'test',      label: 'Test Run',  icon: Play },
  { value: 'schedule',  label: 'Schedule',  icon: Clock },
  { value: 'runs',      label: 'Recent Runs', icon: History },
] as const

export function SkillEditTabs({
  runsCount,
  schedulesCount,
  configure,
  testRun,
  schedule,
  runs,
}: Props) {
  const [value, setValue] = useState<typeof TABS[number]['value']>('configure')

  const counts: Record<string, number | undefined> = {
    schedule: schedulesCount > 0 ? schedulesCount : undefined,
    runs: runsCount > 0 ? runsCount : undefined,
  }

  return (
    <Tabs value={value} onValueChange={(v) => setValue(v as typeof value)} className="gap-6">
      {/* Custom tab bar — gives us icons + count chips and matches the
          premium chrome the rest of the app uses. */}
      <div className="-mx-1 overflow-x-auto">
        <TabsList className="h-11 w-fit min-w-full sm:min-w-0 rounded-xl bg-muted/50 ring-1 ring-inset ring-border/60 p-1 backdrop-blur">
          {TABS.map(({ value: v, label, icon: Icon }) => {
            const count = counts[v]
            return (
              <TabsTrigger
                key={v}
                value={v}
                className="group relative h-9 gap-2 rounded-lg px-3.5 text-[13px] font-medium data-[state=active]:bg-card data-[state=active]:shadow-sm data-[state=active]:ring-1 data-[state=active]:ring-inset data-[state=active]:ring-border/60 data-[state=active]:text-foreground"
              >
                <Icon className="h-3.5 w-3.5 text-muted-foreground group-data-[state=active]:text-primary transition-colors" strokeWidth={2.2} />
                <span>{label}</span>
                {count != null && (
                  <span className="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary/15 px-1.5 text-[10px] font-semibold tabular-nums text-primary ring-1 ring-inset ring-primary/25">
                    {count}
                  </span>
                )}
              </TabsTrigger>
            )
          })}
        </TabsList>
      </div>

      <TabsContent value="configure" className="space-y-6">
        {configure}
      </TabsContent>
      <TabsContent value="test" className="space-y-6">
        {testRun}
      </TabsContent>
      <TabsContent value="schedule" className="space-y-6">
        {schedule}
      </TabsContent>
      <TabsContent value="runs" className="space-y-6">
        {runs}
      </TabsContent>
    </Tabs>
  )
}
