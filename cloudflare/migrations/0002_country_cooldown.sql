-- Checkers Royale 2.0 — Cloudflare D1 Migration
-- Migration: 0002_country_cooldown.sql
-- Adds permanent server-side timestamp for the 30-day country change cooldown.

ALTER TABLE users ADD COLUMN country_changed_at INTEGER DEFAULT NULL;
