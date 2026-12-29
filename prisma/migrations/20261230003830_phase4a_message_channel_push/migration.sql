-- Phase 4A: Add 'push' value to MessageChannel enum in isolation
-- PostgreSQL requires new enum values to be committed before being referenced.

ALTER TYPE "MessageChannel" ADD VALUE IF NOT EXISTS 'push';
