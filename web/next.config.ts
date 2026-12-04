import path from 'node:path';
import dotenv from 'dotenv';
import type { NextConfig } from 'next';

// Load shared environment variables from root INDRA BOT .env cleanly
dotenv.config({ path: path.resolve(process.cwd(), '..', '.env'), quiet: true });
dotenv.config({ path: path.resolve(process.cwd(), '.env'), quiet: true });

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
