import { developerExportQuerySchema, exportFormatSchema } from '@openfix/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Container } from '../../container';
import { renderAnalysisMarkdown, renderRunMarkdown } from './markdown';

const idParams = z.object({ id: z.uuid() });

/** `2026-01-02T03:04:05.000Z` → `20260102-030405`, safe inside a file name. */
const stamp = (iso: string): string => iso.replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

export const developerRoutes: FastifyPluginAsyncZod<{ container: Container }> = async (
  app,
  { container },
) => {
  const { developer } = container;

  // These answer with a file, so there is no response schema: the bundles are built from typed
  // values and validated in the tests.
  app.get(
    '/api/runs/:id/export',
    { schema: { params: idParams, querystring: exportFormatSchema } },
    async (request, reply) => {
      const bundle = await developer.exportRun(request.params.id);
      const name = `openfix-run-${request.params.id.slice(0, 8)}-${stamp(bundle.generatedAt)}`;
      if (request.query.format === 'md') {
        return reply
          .header('content-disposition', `attachment; filename="${name}.md"`)
          .type('text/markdown; charset=utf-8')
          .send(renderRunMarkdown(bundle));
      }
      return reply
        .header('content-disposition', `attachment; filename="${name}.json"`)
        .type('application/json; charset=utf-8')
        .send(JSON.stringify(bundle, null, 2));
    },
  );

  app.get(
    '/api/analyses/:id/export',
    { schema: { params: idParams, querystring: exportFormatSchema } },
    async (request, reply) => {
      const bundle = await developer.exportAnalysis(request.params.id);
      const name = `openfix-analysis-${request.params.id.slice(0, 8)}-${stamp(bundle.generatedAt)}`;
      if (request.query.format === 'md') {
        return reply
          .header('content-disposition', `attachment; filename="${name}.md"`)
          .type('text/markdown; charset=utf-8')
          .send(renderAnalysisMarkdown(bundle));
      }
      return reply
        .header('content-disposition', `attachment; filename="${name}.json"`)
        .type('application/json; charset=utf-8')
        .send(JSON.stringify(bundle, null, 2));
    },
  );

  app.get(
    '/api/developer/export',
    { schema: { querystring: developerExportQuerySchema } },
    async (request, reply) => {
      const bundle = await developer.exportAll(request.query);
      return reply
        .header(
          'content-disposition',
          `attachment; filename="openfix-export-${stamp(bundle.generatedAt)}.json"`,
        )
        .type('application/json; charset=utf-8')
        .send(JSON.stringify(bundle, null, 2));
    },
  );
};
