#!/usr/bin/env node
/**
 * OpenGrok MCP Server - Main Entry Point
 * 
 * This file sets up the MCP server that provides OpenGrok code search
 * capabilities to VS Code via the Model Context Protocol.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
} from '@modelcontextprotocol/sdk/types.js';

import { OpenGrokClient } from './opengrok-client.js';
import { loadConfig } from './config.js';
import { OpenGrokAuth } from './auth.js';

// load settings from env vars
const appConfig = loadConfig();
let grokClient: OpenGrokClient;
let authManager: OpenGrokAuth | undefined;

/**
 * Sets up the OpenGrok client with proper authentication.
 * Handles both OAuth/SSO and basic auth scenarios.
 */
async function setupClient(): Promise<void> {
  try {
    // oauth/sso path - most corporate setups use this
    if (appConfig.useOAuth || (!appConfig.username && !appConfig.password)) {
      console.error('Using OAuth/SSO authentication...');
      authManager = new OpenGrokAuth({
        baseUrl: appConfig.baseUrl,
        cookieString: appConfig.cookieString,
      });

      const authenticated = await authManager.isAuthenticated();
      if (!authenticated && !appConfig.cookieString) {
        // print setup instructions for the user
        console.error('⚠️  Not authenticated. Please do the following:');
        console.error('');
        console.error('1. Visit: ' + appConfig.baseUrl);
        console.error('2. Log in with your SSO credentials');
        console.error('3. Open Developer Tools (F12) → Application → Cookies');
        console.error('4. Copy the cookie value (look for JSESSIONID or session cookie)');
        console.error('5. Set environment variable:');
        console.error('   export OPENGROK_COOKIES="<paste-cookie-value-here>"');
        console.error('6. Restart VS Code');
        console.error('');
      } else if (authenticated) {
        console.error('✓ Successfully authenticated with OAuth/SSO');
      }

      grokClient = new OpenGrokClient(
        appConfig.baseUrl,
        authManager.getCookieJar()
      );
    } else {
      // basic auth fallback
      console.error('Using basic authentication...');
      grokClient = new OpenGrokClient(
        appConfig.baseUrl,
        undefined,
        appConfig.username,
        appConfig.password
      );
    }
  } catch (err) {
    console.error('Failed to initialize client:', err);
    // create a barebones client so server can at least start
    grokClient = new OpenGrokClient(appConfig.baseUrl);
  }
}

// available MCP tools - these get exposed to the LLM
const availableTools: Tool[] = [
  {
    name: 'opengrok_search',
    description: 'Search for code in OpenGrok with different search modes. Returns file paths, line numbers, and code snippets.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search query string',
        },
        project: {
          type: 'string',
          description: 'Project to search in (REQUIRED). Use opengrok_list_projects to see available projects.',
        },
        searchType: {
          type: 'string',
          enum: ['full', 'defs', 'refs', 'path', 'hist'],
          description: 'Type of search: full=full-text, defs=definitions, refs=symbol references, path=file paths, hist=git history',
          default: 'full',
        },
        language: {
          type: 'string',
          description: 'Filter by language (e.g., java, cxx, python, js, cpp, c, go, rust, etc.). Leave empty for all languages.',
        },
        maxResults: {
          type: 'number',
          description: 'Maximum number of results to return (default: 50)',
          default: 50,
        },
      },
      required: ['query', 'project'],
    },
  },
  {
    name: 'opengrok_get_file',
    description: 'Get the content of a specific file from OpenGrok. IMPORTANT: Use the full path from search results directly (e.g., "ProjectName/path/to/file"). Omit the project parameter - it typically causes 404 errors.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Full file path including project name from search results (e.g., ProjectName/src/main/file.java). The path should already contain the project prefix.',
        },
        project: {
          type: 'string',
          description: 'Project name (DEPRECATED - omit this. Only use if path does not include project prefix and file still cannot be found.)',
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'opengrok_xref',
    description: 'Find cross-references for a symbol (definitions and usages).',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: {
          type: 'string',
          description: 'Symbol name to find references for',
        },
        project: {
          type: 'string',
          description: 'Project name (optional)',
        },
      },
      required: ['symbol'],
    },
  },
  {
    name: 'opengrok_list_projects',
    description: 'List all available projects in OpenGrok.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

// spin up the MCP server instance
const mcpServer = new Server(
  {
    name: 'opengrok-mcp-server',
    version: '1.0.0',
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// handler for listing available tools
mcpServer.setRequestHandler(ListToolsRequestSchema, async () => {
  return { tools: availableTools };
});

// handler for executing tool calls from the LLM
mcpServer.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case 'opengrok_search': {
        const { query, project, searchType = 'full', language, maxResults = 50 } = args as {
          query: string;
          project?: string;
          searchType?: 'full' | 'defs' | 'refs' | 'path' | 'hist';
          language?: string;
          maxResults?: number;
        };

        // project is mandatory for searches
        if (!project || project.trim() === '') {
          throw new Error('Project parameter is required. Use opengrok_list_projects to see available projects.');
        }

        const searchResults = await grokClient.search(
          query,
          project,
          searchType,
          language,
          maxResults
        );

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(searchResults, null, 2),
            },
          ],
        };
      }

      case 'opengrok_get_file': {
        const { path, project } = args as {
          path: string;
          project?: string;
        };

        const fileData = await grokClient.getFileContent(
          path,
          project || appConfig.defaultProject
        );

        return {
          content: [
            {
              type: 'text',
              text: fileData.content,
            },
          ],
        };
      }

      case 'opengrok_xref': {
        const { symbol, project } = args as {
          symbol: string;
          project?: string;
        };

        const xrefs = await grokClient.getCrossReferences(
          symbol,
          project || appConfig.defaultProject
        );

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(xrefs, null, 2),
            },
          ],
        };
      }

      case 'opengrok_list_projects': {
        const projectList = await grokClient.listProjects();

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(projectList, null, 2),
            },
          ],
        };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (err: any) {
    return {
      content: [
        {
          type: 'text',
          text: `Error: ${err.message}`,
        },
      ],
      isError: true,
    };
  }
});

/**
 * Main entry point - starts up the server and connects transport
 */
async function startServer(): Promise<void> {
  // get auth ready first
  await setupClient();

  const transport = new StdioServerTransport();
  await mcpServer.connect(transport);
  
  console.error('OpenGrok MCP Server running on stdio');
  console.error(`Connected to: ${appConfig.baseUrl}`);
  if (appConfig.defaultProject) {
    console.error(`Default project: ${appConfig.defaultProject}`);
  }
}

// kick things off
startServer().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
