import type { Skill } from '../skill';
import { DEPENDENCY_FIXES } from './dependency-fixes';
import { DEPLOYMENT_REVIEW } from './deployment-review';
import { DOCKER_VERIFICATION } from './docker-verification';
import { FIX_WORKFLOW } from './fix-workflow';
import { HARDENED_IMAGES } from './hardened-images';
import { PRODUCTION_READINESS } from './production-readiness';

export const BUILTIN_SKILLS: readonly Skill[] = [
  FIX_WORKFLOW,
  DEPLOYMENT_REVIEW,
  PRODUCTION_READINESS,
  DOCKER_VERIFICATION,
  DEPENDENCY_FIXES,
  HARDENED_IMAGES,
];

export const FIX_WORKFLOW_SKILL = FIX_WORKFLOW.name;
export const DEPENDENCY_FIXES_SKILL = DEPENDENCY_FIXES.name;
export const HARDENED_IMAGES_SKILL = HARDENED_IMAGES.name;
