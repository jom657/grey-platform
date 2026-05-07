import { Text } from '@react-email/components'
import * as React from 'react'

export interface TaskListEntry {
  taskTitle: string
  /** For completed: pre-rendered HTML statement (already markdown→HTML). */
  statementHtml?: string
  /** For ongoing: subtask progress. */
  subtasksDone?: number
  subtasksTotal?: number
  completedSubtaskTitles?: string[]
  /** For issues: brief context line. */
  issueLine?: string
}

export function TaskList({
  entries,
  mode,
}: {
  entries: TaskListEntry[]
  mode: 'completed' | 'ongoing' | 'issue'
}) {
  if (entries.length === 0) return null
  return (
    <>
      {entries.map((e, i) => (
        <div key={i} style={{ marginBottom: '14px' }}>
          <Text style={titleStyle}>{e.taskTitle}</Text>
          {mode === 'completed' && e.statementHtml && (
            <div style={bodyStyle} dangerouslySetInnerHTML={{ __html: e.statementHtml }} />
          )}
          {mode === 'ongoing' && (
            <div style={bodyStyle}>
              <Text style={progressStyle}>
                {e.subtasksDone ?? 0} of {e.subtasksTotal ?? 0} steps done
              </Text>
              {(e.completedSubtaskTitles ?? []).length > 0 && (
                <ul style={ulStyle}>
                  {(e.completedSubtaskTitles ?? []).map((s, j) => (
                    <li key={j} style={liStyle}>
                      ✓ {s}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {mode === 'issue' && e.issueLine && <Text style={bodyText}>{e.issueLine}</Text>}
        </div>
      ))}
    </>
  )
}

const titleStyle = {
  fontWeight: 600,
  fontSize: '14px',
  color: '#1f2a37',
  margin: '0 0 4px 0',
}
const bodyStyle = { fontSize: '14px', color: '#374151', lineHeight: '1.55' }
const bodyText = { ...bodyStyle, margin: '0' }
const progressStyle = {
  fontSize: '13px',
  color: '#5b6b7a',
  fontStyle: 'italic',
  margin: '0 0 4px 0',
}
const ulStyle = { paddingLeft: '20px', margin: '4px 0' }
const liStyle = { fontSize: '13px', color: '#374151', margin: '2px 0' }
