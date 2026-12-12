#!/usr/bin/env node
// Probation as a stdio MCP server: add it to any MCP client, and your agent can
// vet a tool server before connecting it.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { buildMcpServer } from './mcp-tools.js';

const server = buildMcpServer();
await server.connect(new StdioServerTransport());
