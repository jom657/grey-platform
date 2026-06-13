import prisma from "@/lib/prisma";

export interface CreateEmailTemplateInput {
  name: string;
  description: string | null;
  subject: string;
  bodyMarkdown: string;
  enabled: boolean;
  createdById: string;
}

export interface CreateEmailTemplateResult {
  id: string;
  name: string;
  subject: string;
  enabled: boolean;
}

export class EmailTemplateValidationError extends Error {
  constructor(message: string, public statusCode: 400 | 404) {
    super(message);
    this.name = "EmailTemplateValidationError";
  }
}

const NAME_MAX = 120;
const SUBJECT_MAX = 250;

/**
 * Validate + create an EmailTemplate row. Shared by the external REST route
 * and the MCP tool so they cannot drift.
 *
 * Throws EmailTemplateValidationError(400) for empty/oversize fields and
 * EmailTemplateValidationError(404) when createdById doesn't resolve to an
 * active user. Anything else propagates as a normal exception.
 */
export async function createEmailTemplateFromPayload(
  input: CreateEmailTemplateInput
): Promise<CreateEmailTemplateResult> {
  const name = input.name.trim();
  const subject = input.subject.trim();
  const body = input.bodyMarkdown;

  if (!name) throw new EmailTemplateValidationError("name is required", 400);
  if (!subject)
    throw new EmailTemplateValidationError("subject is required", 400);
  if (!body || !body.trim())
    throw new EmailTemplateValidationError("bodyMarkdown is required", 400);
  if (name.length > NAME_MAX)
    throw new EmailTemplateValidationError(
      `name is too long (max ${NAME_MAX} chars)`,
      400
    );
  if (subject.length > SUBJECT_MAX)
    throw new EmailTemplateValidationError(
      `subject is too long (max ${SUBJECT_MAX} chars)`,
      400
    );

  const creator = await prisma.user.findUnique({
    where: { id: input.createdById },
    select: { id: true, isActive: true },
  });
  if (!creator || !creator.isActive) {
    throw new EmailTemplateValidationError(
      "createdById user not found or inactive",
      404
    );
  }

  const row = await prisma.emailTemplate.create({
    data: {
      name,
      description: input.description?.trim() || null,
      subject,
      bodyMarkdown: body,
      enabled: input.enabled,
      createdById: input.createdById,
    },
    select: { id: true, name: true, subject: true, enabled: true },
  });

  return row;
}
