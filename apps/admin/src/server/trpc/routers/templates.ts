import { z } from 'zod';
import { router, tenantProcedure, adminProcedure } from '../init';
import { sanitizeHtml } from '@/lib/sanitize';
import { TRPCError } from '@trpc/server';
import type { TenantPrisma } from '@signflow/db';

const variableSchema = z.array(z.object({
  name: z.string(),
  type: z.enum(['text', 'image', 'color', 'number']),
  default: z.unknown().optional(),
}));

// Explicit output schema breaks tRPC's client-side type inference away from
// Prisma's deeply recursive Json return type, which otherwise blows past
// TypeScript's instantiation depth limit in the admin app's build.
const templateOutput = z.object({
  id: z.string(),
  name: z.string(),
  html: z.string(),
  css: z.string().nullable(),
  variables: z.unknown(),
  thumbnail: z.string().nullable(),
  createdBy: z.string(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const templatesRouter = router({
  list: tenantProcedure
    .output(z.array(templateOutput))
    .query(({ ctx }) =>
      ctx.db.template.findMany({ orderBy: { createdAt: 'desc' } })
    ),

  get: tenantProcedure
    .input(z.object({ id: z.string() }))
    .output(templateOutput)
    .query(async ({ ctx, input }) => {
      const t = await ctx.db.template.findUnique({ where: { id: input.id } });
      if (!t) throw new TRPCError({ code: 'NOT_FOUND' });
      return t;
    }),

  create: tenantProcedure
    .input(z.object({
      name: z.string().min(1),
      html: z.string(),
      css: z.string().optional(),
      variables: variableSchema.default([]),
    }))
    .output(templateOutput)
    .mutation(({ ctx, input }) =>
      ctx.db.template.create({
        data: {
          name: input.name,
          html: sanitizeHtml(input.html),
          css: input.css ?? null,
          variables: input.variables as unknown as TenantPrisma.InputJsonValue,
          createdBy: ctx.session.user.id,
        },
      })
    ),

  update: adminProcedure
    .input(z.object({
      id: z.string(),
      name: z.string().min(1).optional(),
      html: z.string().optional(),
      css: z.string().nullable().optional(),
      variables: variableSchema.optional(),
    }))
    .output(templateOutput)
    .mutation(({ ctx, input }) => {
      const { id, html, variables, ...rest } = input;
      return ctx.db.template.update({
        where: { id },
        data: {
          ...rest,
          html: html !== undefined ? sanitizeHtml(html) : undefined,
          variables: variables !== undefined
            ? variables as unknown as TenantPrisma.InputJsonValue
            : undefined,
        },
      });
    }),

  instantiate: tenantProcedure
    .input(z.object({
      templateId: z.string(),
      name: z.string().min(1),
      variableValues: z.record(z.string()).default({}),
      duration: z.number().int().min(1).default(30),
    }))
    .mutation(async ({ ctx, input }) => {
      const template = await ctx.db.template.findUnique({ where: { id: input.templateId } });
      if (!template) throw new TRPCError({ code: 'NOT_FOUND' });

      return ctx.db.contentItem.create({
        data: {
          name: input.name,
          type: 'HTML_TEMPLATE',
          url: '',
          templateId: input.templateId,
          metadata: { variableValues: input.variableValues },
          duration: input.duration,
          status: process.env.CONTENT_APPROVAL_REQUIRED === 'true' ? 'PENDING' : 'APPROVED',
          uploadedBy: ctx.session.user.id,
        },
      });
    }),

  delete: adminProcedure
    .input(z.object({ id: z.string() }))
    .mutation(({ ctx, input }) => ctx.db.template.delete({ where: { id: input.id } })),
});
