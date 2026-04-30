'use client'

import { useState } from 'react'
import {
  BookOpen, Globe, Brain, Loader2, Check, X, ExternalLink,
  ChevronDown, ChevronRight, Sparkles, AlertCircle,
  Bot, Wrench, Link2, FolderKanban, ListTodo, FileText,
  BarChart3, FolderSearch, Plus, Pencil, MessageSquare,
} from 'lucide-react'

export type ToolCallState = 'proposed' | 'running' | 'done' | 'error' | 'declined'

export interface ToolCallSource {
  title: string
  url?: string
}

export interface ToolCallUI {
  id: string
  name: string
  args: Record<string, unknown>
  state: ToolCallState
  summary?: string
  sources?: ToolCallSource[]
  error?: string
}

type IconComp = React.ComponentType<{ className?: string; style?: React.CSSProperties }>
const ICONS: Record<string, IconComp> = {
  // KB / web / memory
  searchKnowledgeBase: BookOpen as IconComp,
  webSearch: Globe as IconComp,
  saveMemory: Brain as IconComp,
  // Self-management
  listAgents: Bot as IconComp,
  listSkills: Wrench as IconComp,
  createAgent: Bot as IconComp,
  updateAgent: Pencil as IconComp,
  attachSkill: Link2 as IconComp,
  // Project integration
  listLinkedProjects: FolderKanban as IconComp,
  listProjectSubprojects: FolderKanban as IconComp,
  listProjectTasks: ListTodo as IconComp,
  getProjectTask: ListTodo as IconComp,
  getProjectOverview: FileText as IconComp,
  getProjectProgress: BarChart3 as IconComp,
  searchProjectFiles: FolderSearch as IconComp,
  listProjectFiles: FolderSearch as IconComp,
  createProjectTask: Plus as IconComp,
  updateProjectTask: Pencil as IconComp,
  addTaskComment: MessageSquare as IconComp,
}

const C_SKY    = { bg: 'rgba(14,165,233,0.06)', border: 'rgba(14,165,233,0.2)', text: '#7dd3fc', accent: '#0ea5e9' }
const C_AMBER  = { bg: 'rgba(245,158,11,0.06)', border: 'rgba(245,158,11,0.2)', text: '#fcd34d', accent: '#f59e0b' }
const C_PINK   = { bg: 'rgba(236,72,153,0.06)', border: 'rgba(236,72,153,0.2)', text: '#f472b6', accent: '#ec4899' }
const C_VIOLET = { bg: 'rgba(139,92,246,0.06)', border: 'rgba(139,92,246,0.2)', text: '#c4b5fd', accent: '#8b5cf6' }
const C_EMERALD= { bg: 'rgba(16,185,129,0.06)', border: 'rgba(16,185,129,0.2)', text: '#6ee7b7', accent: '#10b981' }
const C_INDIGO = { bg: 'rgba(99,102,241,0.06)', border: 'rgba(99,102,241,0.2)', text: '#a5b4fc', accent: '#6366f1' }

const COLORS: Record<string, { bg: string; border: string; text: string; accent: string }> = {
  searchKnowledgeBase: C_SKY,
  webSearch: C_AMBER,
  saveMemory: C_PINK,
  // self-management → violet
  listAgents: C_VIOLET, listSkills: C_VIOLET, createAgent: C_VIOLET, updateAgent: C_VIOLET, attachSkill: C_VIOLET,
  // project integration → emerald (read) / indigo (mutating)
  listLinkedProjects: C_EMERALD, listProjectSubprojects: C_EMERALD,
  listProjectTasks: C_EMERALD, getProjectTask: C_EMERALD,
  getProjectOverview: C_EMERALD, getProjectProgress: C_EMERALD,
  searchProjectFiles: C_EMERALD, listProjectFiles: C_EMERALD,
  createProjectTask: C_INDIGO, updateProjectTask: C_INDIGO, addTaskComment: C_INDIGO,
}

const LABELS: Record<string, string> = {
  searchKnowledgeBase: 'Knowledge Base search',
  webSearch: 'Web search',
  saveMemory: 'Save memory',
  listAgents: 'List agents',
  listSkills: 'List skills',
  createAgent: 'Create agent',
  updateAgent: 'Update agent',
  attachSkill: 'Attach skill',
  listLinkedProjects: 'List connected projects',
  listProjectSubprojects: 'List project boards',
  listProjectTasks: 'List tasks',
  getProjectTask: 'Get task detail',
  getProjectOverview: 'Project overview',
  getProjectProgress: 'Project progress',
  searchProjectFiles: 'Search Drive files',
  listProjectFiles: 'List Drive files',
  createProjectTask: 'Create task',
  updateProjectTask: 'Update task',
  addTaskComment: 'Add task comment',
}

function formatArgs(name: string, args: Record<string, unknown>): string {
  if (name === 'searchKnowledgeBase' || name === 'webSearch') {
    return String(args.query ?? '')
  }
  if (name === 'saveMemory') {
    const type = String(args.memoryType ?? 'FACT')
    const content = String(args.content ?? '')
    return `[${type}] ${content}`
  }
  return JSON.stringify(args)
}

interface Props {
  call: ToolCallUI
  onApprove?: (id: string, approve: boolean) => void
  approving?: boolean
}

export function ToolCallCard({ call, onApprove, approving }: Props) {
  const [expanded, setExpanded] = useState(call.state === 'proposed' || call.state === 'error')
  const Icon = ICONS[call.name] ?? Sparkles
  const c = COLORS[call.name] ?? { bg: 'rgba(255,255,255,0.04)', border: 'rgba(255,255,255,0.1)', text: '#e5e7eb', accent: '#a78bfa' }
  const label = LABELS[call.name] ?? call.name
  const argSummary = formatArgs(call.name, call.args)

  return (
    <div
      className="rounded-xl px-3 py-2.5 w-full text-xs"
      style={{ background: c.bg, border: `1px solid ${c.border}` }}
    >
      {/* Header row */}
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-2 w-full text-left group"
      >
        <div className="shrink-0 w-6 h-6 rounded-md flex items-center justify-center" style={{ background: `${c.accent}25` }}>
          {call.state === 'running' ? (
            <Loader2 className="w-3 h-3 animate-spin" style={{ color: c.accent }} />
          ) : call.state === 'done' ? (
            <Check className="w-3 h-3" style={{ color: c.accent }} />
          ) : call.state === 'error' ? (
            <AlertCircle className="w-3 h-3 text-red-400" />
          ) : call.state === 'declined' ? (
            <X className="w-3 h-3 text-white/30" />
          ) : (
            <Icon className="w-3 h-3" style={{ color: c.accent }} />
          )}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="font-medium" style={{ color: c.text }}>{label}</span>
            <span className="text-white/30 truncate text-[11px]">— {argSummary}</span>
          </div>
        </div>
        <span className="text-white/25 shrink-0">
          {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
        </span>
      </button>

      {/* Approval buttons — always visible when proposed */}
      {call.state === 'proposed' && onApprove && (
        <div className="flex items-center gap-2 mt-2 pt-2" style={{ borderTop: `1px dashed ${c.border}` }}>
          <button
            onClick={() => onApprove(call.id, true)}
            disabled={approving}
            className="flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium text-white transition-colors disabled:opacity-50"
            style={{ background: c.accent }}
          >
            {approving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
            Approve
          </button>
          <button
            onClick={() => onApprove(call.id, false)}
            disabled={approving}
            className="flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium text-white/50 hover:text-white hover:bg-white/05 transition-colors disabled:opacity-50"
          >
            <X className="w-3 h-3" />
            Decline
          </button>
        </div>
      )}

      {/* Expanded content */}
      {expanded && (
        <div className="mt-2 pt-2 space-y-2" style={{ borderTop: `1px dashed ${c.border}` }}>
          {/* Full args */}
          {call.name === 'saveMemory' && (
            <div className="text-white/50 leading-relaxed">
              <span className="text-white/35 text-[10px] uppercase tracking-wider">Memory: </span>
              <span className="text-white/70">{String(call.args.content ?? '')}</span>
              <span className="ml-2 px-1.5 py-0.5 rounded text-[9px] uppercase tracking-wider" style={{ background: `${c.accent}20`, color: c.text }}>
                {String(call.args.memoryType ?? 'FACT')}
              </span>
            </div>
          )}

          {/* Result summary */}
          {call.state === 'done' && call.summary && (
            <div className="text-white/45 leading-relaxed whitespace-pre-wrap line-clamp-6">
              {call.summary.length > 400 ? `${call.summary.slice(0, 400)}…` : call.summary}
            </div>
          )}
          {call.state === 'error' && (
            <div className="text-red-300/80 leading-relaxed">{call.error ?? call.summary ?? 'Tool failed'}</div>
          )}
          {call.state === 'declined' && (
            <div className="text-white/30 italic">User declined this action.</div>
          )}

          {/* Sources */}
          {call.sources && call.sources.length > 0 && (
            <div className="space-y-1">
              <div className="text-[9px] uppercase tracking-wider text-white/30">Sources</div>
              {call.sources.map((s, i) =>
                s.url ? (
                  <a
                    key={i}
                    href={s.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-start gap-1.5 text-white/40 hover:text-white/80 transition-colors"
                  >
                    <ExternalLink className="w-3 h-3 mt-0.5 shrink-0" />
                    <span className="truncate">{s.title || s.url}</span>
                  </a>
                ) : (
                  <div key={i} className="flex items-start gap-1.5 text-white/40">
                    <BookOpen className="w-3 h-3 mt-0.5 shrink-0" />
                    <span className="truncate">{s.title}</span>
                  </div>
                )
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
