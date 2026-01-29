/**
 * Configuration loader for OpenGrok MCP Server
 * 
 * Reads settings from environment variables - makes it easy to configure
 * via mcp.json or shell environment
 */

export interface ServerConfig {
  baseUrl: string;
  defaultProject?: string;
  username?: string;
  password?: string;
  cookieString?: string;
  useOAuth?: boolean;
}

/**
 * Load config from environment variables with sensible defaults
 */
export function loadConfig(): ServerConfig {
  return {
    baseUrl: process.env.OPENGROK_URL || 'http://localhost:8080/source',
    defaultProject: process.env.OPENGROK_DEFAULT_PROJECT || undefined,
    username: process.env.OPENGROK_USERNAME || undefined,
    password: process.env.OPENGROK_PASSWORD || undefined,
    cookieString: process.env.OPENGROK_COOKIES || undefined,
    useOAuth: process.env.OPENGROK_USE_OAUTH === 'true',
  };
}
