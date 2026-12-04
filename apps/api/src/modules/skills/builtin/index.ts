import type { Skill } from '../skill';
import { DEPLOYMENT_REVIEW } from './deployment-review';
import { DOCKER_VERIFICATION } from './docker-verification';
import { FIX_WORKFLOW } from './fix-workflow';
import { PRODUCTION_READINESS } from './production-readiness';

export const BUILTIN_SKILLS: readonly Skill[] = [
  FIX_WORKFLOW,
  DEPLOYMENT_REVIEW,
  PRODUCTION_READINESS,
  DOCKER_VERIFICATION,
];

export const FIX_WORKFLOW_SKILL = FIX_WORKFLOW.name;
