// TODO(legal): name the operating company
import Link from "next/link";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { BrandLogo } from "@/components/shared/brand-logo";
import { LEGAL_SUPPORT_EMAIL } from "@/content/legal/constants";
import { getPlatformBrand } from "@/lib/platform/brand";

const markdownComponents: Components = {
  h2: ({ children }) => (
    <h2 className="mt-10 mb-3 text-lg font-semibold tracking-tight text-foreground">{children}</h2>
  ),
  p: ({ children }) => <p className="my-3 leading-7 text-foreground/80">{children}</p>,
  ul: ({ children }) => <ul className="my-3 list-disc space-y-2 pl-6 text-foreground/80">{children}</ul>,
  li: ({ children }) => <li className="leading-7 [overflow-wrap:anywhere]">{children}</li>,
  table: ({ children }) => (
    <div className="my-5 overflow-x-auto rounded-xl border border-border">
      <table className="w-full min-w-[560px] border-collapse text-left text-sm">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-muted/50">{children}</thead>,
  th: ({ children }) => (
    <th className="border-b border-border px-3 py-2 align-top font-semibold text-foreground">{children}</th>
  ),
  td: ({ children }) => (
    <td className="border-b border-border/60 px-3 py-2.5 align-top leading-6 text-foreground/80">{children}</td>
  ),
  strong: ({ children }) => <strong className="font-semibold text-foreground">{children}</strong>,
  a: ({ href, children }) => {
    const external = href?.startsWith("http");
    return (
      <a
        href={href}
        className="font-medium text-primary underline underline-offset-2 hover:opacity-80 [overflow-wrap:anywhere]"
        {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      >
        {children}
      </a>
    );
  },
};

const LINKS = [
  { href: "/privacy", label: "Privacy Policy" },
  { href: "/terms", label: "Terms of Service" },
];

export function LegalDocument({
  title,
  lastUpdated,
  markdown,
}: {
  title: string;
  lastUpdated: string;
  markdown: string;
}) {
  const brand = getPlatformBrand();
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-6 py-4">
          <Link href="/" aria-label={`${brand.name} home`}>
            <BrandLogo variant="full" size="sm" />
          </Link>
          <nav className="flex gap-5 text-sm">
            {LINKS.map((l) => (
              <Link key={l.href} href={l.href} className="text-muted-foreground hover:text-foreground">
                {l.label}
              </Link>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-6 py-12">
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">Last updated: {lastUpdated}</p>
        <article className="mt-6 text-[15px]">
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
            {markdown}
          </ReactMarkdown>
        </article>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-3xl flex-col gap-2 px-6 py-6 text-xs text-muted-foreground sm:flex-row sm:justify-between">
          <p>&copy; {new Date().getFullYear()} {brand.name}</p>
          <a href={`mailto:${LEGAL_SUPPORT_EMAIL}`} className="hover:text-foreground">
            {LEGAL_SUPPORT_EMAIL}
          </a>
        </div>
      </footer>
    </div>
  );
}
