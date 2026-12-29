-- Phase 3A: Add 'accepted' and 'rejected' values to OrderStatus enum in isolation
-- PostgreSQL requires new enum values to be committed before being referenced.

ALTER TYPE "OrderStatus" ADD VALUE IF NOT EXISTS 'accepted';
ALTER TYPE "OrderStatus" ADD VALUE IF NOT EXISTS 'rejected';
