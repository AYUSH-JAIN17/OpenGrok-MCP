/**
 * OpenGrok API Client
 * 
 * Handles communication with OpenGrok web interface - parsing HTML responses
 * since OpenGrok doesn't have a proper JSON API for everything we need.
 */
import axios, { AxiosInstance } from 'axios';
import { CookieJar } from 'tough-cookie';
import { wrapper } from 'axios-cookiejar-support';

// types for search results
export interface SearchHit {
  path: string;
  line: number;
  snippet: string;
  project: string;
}

export interface FileData {
  path: string;
  content: string;
  project: string;
}

export interface XrefEntry {
  symbol: string;
  file: string;
  line: number;
  type: 'definition' | 'reference';
}

/**
 * Client for talking to OpenGrok via its web interface
 * Scrapes HTML responses since the API is limited
 */
export class OpenGrokClient {
  private httpClient: AxiosInstance;
  private grokUrl: string;

  constructor(baseUrl: string, cookieJar?: CookieJar, username?: string, password?: string) {
    this.grokUrl = baseUrl.replace(/\/$/, ''); // strip trailing slash if any
    
    const axiosConfig: any = {
      baseURL: this.grokUrl,
      timeout: 30000,
      headers: {
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
      validateStatus: () => true, // handle all status codes manually
      withCredentials: true,
    };

    // cookie jar for SSO/OAuth sessions
    if (cookieJar) {
      this.httpClient = wrapper(axios.create(axiosConfig)) as any;
      (this.httpClient.defaults as any).jar = cookieJar;
    } else {
      // basic auth fallback
      if (username && password) {
        axiosConfig.auth = {
          username,
          password,
        };
      }
      this.httpClient = axios.create(axiosConfig);
    }
  }

  /**
   * Search code in OpenGrok
   * @param query - what to search for
   * @param project - which project (required by opengrok)
   * @param searchType - full text, definitions, refs, etc
   * @param language - optional filter like 'java', 'python'
   * @param limit - cap the results
   */
  async search(
    query: string,
    project: string,
    searchType: 'full' | 'defs' | 'refs' | 'path' | 'hist' = 'full',
    language?: string,
    limit: number = 50
  ): Promise<SearchHit[]> {
    if (!project) {
      throw new Error('Project is required for OpenGrok search. Please specify a project.');
    }

    try {
      // build up the query params based on search mode
      const queryParams: any = {
        project,
        xrd: '',
        nn: '1',
      };

      // map search type to the right param
      switch (searchType) {
        case 'defs':
          queryParams.defs = query;
          break;
        case 'refs':
          queryParams.refs = query;
          break;
        case 'path':
          queryParams.path = query;
          break;
        case 'hist':
          queryParams.hist = query;
          break;
        case 'full':
        default:
          queryParams.full = query;
          break;
      }

      // language filter - empty string means all
      queryParams.type = language || '';

      const resp = await this.httpClient.get('/search', { params: queryParams, maxRedirects: 10 });
      
      // check if we hit auth issues
      if (resp.status === 401 || resp.status === 403) {
        console.error(`[OpenGrok] Auth failed (${resp.status}). Cookies probably expired.`);
        console.error(`[OpenGrok] Update OPENGROK_COOKIES in your config.`);
        console.error(`[OpenGrok] Steps:`);
        console.error(`[OpenGrok]   1. Visit: ${this.grokUrl}`);
        console.error(`[OpenGrok]   2. Open DevTools (F12) → Application → Cookies`);
        console.error(`[OpenGrok]   3. Copy the Cookie string from Request Headers`);
        console.error(`[OpenGrok]   4. Update OPENGROK_COOKIES in mcp.json`);
        console.error(`[OpenGrok]   5. Reload VS Code`);
        throw new Error(`Authentication failed (${resp.status}). Session cookies expired. Check console for help.`);
      }

      if (resp.status !== 200) {
        throw new Error(`OpenGrok search failed with status ${resp.status}`);
      }

      // parse the HTML mess that opengrok returns
      const hits = this.extractSearchHits(resp.data, project);
      return hits.slice(0, limit);
    } catch (err: any) {
      throw new Error(`OpenGrok search failed: ${err.message}`);
    }
  }

  /**
   * Pull search results out of the HTML response
   * OpenGrok uses <a class="s"> tags for result links
   */
  private extractSearchHits(html: string, project?: string): SearchHit[] {
    const hits: SearchHit[] = [];
    
    // regex to grab the result links - format is /xref/PROJECT/path#LINE
    const linkPattern = /<a\s+class="s"\s+href="\/xref\/([^"]+?)#(\d+)"[^>]*>(.*?)<\/a>/g;
    
    const alreadySeen = new Set<string>();
    let match;
    let totalMatches = 0;

    while ((match = linkPattern.exec(html)) !== null) {
      totalMatches++;
      const filePath = match[1];
      const lineNum = parseInt(match[2], 10) || 0;
      const codeSnippet = match[3];
      
      // dedupe by path:line
      const key = `${filePath}:${lineNum}`;
      if (!alreadySeen.has(key)) {
        alreadySeen.add(key);
        hits.push({
          path: filePath,
          line: lineNum,
          snippet: codeSnippet,
          project: project || 'unknown',
        });
      }
    }

    // some debug logging
    if (totalMatches > 0) {
      console.error(`[OpenGrok] extractSearchHits: ${totalMatches} matches, ${hits.length} unique`);
    } else {
      console.error(`[OpenGrok] extractSearchHits: no matches with main pattern`);
      // fallback check
      const simpleCheck = /<a class="s"/g;
      const found = html.match(simpleCheck);
      console.error(`[OpenGrok] Found ${found ? found.length : 0} <a class="s" elements`);
    }

    return hits;
  }

  /**
   * Fetch a file's contents from OpenGrok
   * 
   * Tip: paths from search results usually include the project name already,
   * so you typically don't need to pass project separately
   */
  async getFileContent(filePath: string, project?: string): Promise<FileData> {
    try {
      // try without project prefix first (usually works better)
      let endpoint = `/xref/${filePath}`;
      let resp = await this.httpClient.get(endpoint);
      
      // 404? try with project prefix as backup
      if (resp.status === 404 && project) {
        endpoint = `/xref/${project}/${filePath}`;
        resp = await this.httpClient.get(endpoint);
      }
      
      if (resp.status === 401 || resp.status === 403) {
        throw new Error(`Auth failed (${resp.status}). Update OPENGROK_COOKIES.`);
      }

      if (resp.status !== 200) {
        throw new Error(`Failed to get file: ${resp.status}. Try using the full path from search results.`);
      }

      // dig out the actual code from the HTML wrapper
      const code = this.parseFileHtml(resp.data);

      return {
        path: filePath,
        content: code,
        project: project || '',
      };
    } catch (err: any) {
      throw new Error(`Failed to get file content: ${err.message}`);
    }
  }

  /**
   * Extract actual file content from opengrok's HTML wrapper
   */
  private parseFileHtml(html: string): string {
    // content is usually inside a <pre> tag
    const preMatch = html.match(/<pre[^>]*>([\s\S]*?)<\/pre>/);
    if (preMatch) {
      return preMatch[1]
        .replace(/<[^>]+>/g, '')  // strip html tags
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .trim();
    }
    return 'File content could not be extracted';
  }

  /**
   * Find where a symbol is defined/used across the codebase
   */
  async getCrossReferences(symbolName: string, project?: string): Promise<XrefEntry[]> {
    try {
      const queryParams: any = {
        q: `definitions:${symbolName}`,
      };

      if (project) {
        queryParams.project = project;
      }

      const resp = await this.httpClient.get('/search', { params: queryParams });
      
      if (resp.status === 401 || resp.status === 403) {
        throw new Error(`Auth failed (${resp.status}). Update OPENGROK_COOKIES.`);
      }

      // reuse the search parser
      const searchHits = this.extractSearchHits(resp.data, project);
      
      const xrefs = searchHits.map(hit => ({
        symbol: symbolName,
        file: hit.path,
        line: hit.line,
        type: 'definition' as const,
      }));

      return xrefs;
    } catch (err: any) {
      throw new Error(`Failed to get cross-references: ${err.message}`);
    }
  }

  /**
   * Get list of all projects in this OpenGrok instance
   */
  async listProjects(): Promise<string[]> {
    try {
      const resp = await this.httpClient.get('/');
      
      if (resp.status === 401 || resp.status === 403) {
        throw new Error(`Auth failed (${resp.status}). Update OPENGROK_COOKIES.`);
      }

      if (resp.status !== 200) {
        throw new Error(`OpenGrok API error: ${resp.status}`);
      }

      // projects are in a select dropdown on the main page
      const names = this.parseProjectDropdown(resp.data);
      return names;
    } catch (err: any) {
      throw new Error(`Failed to list projects: ${err.message}`);
    }
  }

  /**
   * Extract project names from the HTML dropdown
   */
  private parseProjectDropdown(html: string): string[] {
    const projectNames: string[] = [];
    
    // look for <option value="projectname">
    const optionRegex = /<option[^>]*value="([^"]*)"[^>]*>([^<]*)<\/option>/g;
    let match;

    while ((match = optionRegex.exec(html)) !== null) {
      const name = match[1] || match[2];
      if (name && name.trim() !== '') {
        projectNames.push(name.trim());
      }
    }

    return projectNames;
  }
}
