export async function extractPdf(buffer: Buffer): Promise<string> {
  // Dynamic import avoids Turbopack bundling pdf-parse (it uses pdfjs-dist which needs Node APIs)
  const { PDFParse } = await import('pdf-parse')
  const parser = new PDFParse({ data: buffer })
  const result = await parser.getText()
  return result.text.trim()
}
