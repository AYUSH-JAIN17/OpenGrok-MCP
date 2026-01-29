/**
 * Authentication handler for OpenGrok SSO/OAuth
 * 
 * Most corporate OpenGrok instances use SSO which means we need to handle
 * session cookies rather than simple username/password auth.
 */
import axios from 'axios';
import { CookieJar } from 'tough-cookie';
import { wrapper } from 'axios-cookiejar-support';
import open from 'open';
import * as http from 'http';
import * as url from 'url';

export interface AuthOptions {
  baseUrl: string;
  username?: string;
  password?: string;
  cookieString?: string;
}

/**
 * Manages OAuth/SSO authentication for OpenGrok instances
 */
export class OpenGrokAuth {
  private cookies: CookieJar;
  private http;
  private serverUrl: string;

  constructor(options: AuthOptions) {
    this.serverUrl = options.baseUrl;
    this.cookies = new CookieJar();
    
    const httpConfig: any = {
      withCredentials: true,
      maxRedirects: 10,
      validateStatus: () => true,
    };
    this.http = wrapper(axios.create(httpConfig)) as any;
    (this.http.defaults as any).jar = this.cookies;

    // preload cookies if provided
    if (options.cookieString) {
      this.parseCookieString(options.cookieString);
    }
  }

  /**
   * Parse a cookie string and add each cookie to our jar
   */
  private parseCookieString(rawCookies: string): void {
    const parts = rawCookies.split(';');
    for (const part of parts) {
      try {
        this.cookies.setCookieSync(part.trim(), this.serverUrl);
      } catch (e) {
        console.error('Failed to set cookie:', e);
      }
    }
  }

  /**
   * Serialize current cookies back to a string
   */
  getCookieString(): string {
    const allCookies = this.cookies.getCookiesSync(this.serverUrl);
    return allCookies.map((c: any) => c.cookieString()).join('; ');
  }

  /**
   * Start the OAuth flow - opens browser for user to log in
   * Note: this is a bit clunky since MCP doesn't support OAuth natively
   */
  async authenticate(): Promise<boolean> {
    console.error('Starting OAuth authentication flow...');
    console.error(`Please authenticate in your browser at: ${this.serverUrl}`);
    console.error('After login, check your browser cookies and provide them to continue.');
    
    return new Promise((resolve) => {
      // wait a bit then tell user to set cookies manually
      // not ideal but oauth in MCP is tricky
      setTimeout(() => {
        console.error('Note: Set OPENGROK_COOKIES environment variable with your session cookies.');
        resolve(false);
      }, 5000);
    });
  }

  /**
   * Quick check to see if our current cookies are valid
   */
  async isAuthenticated(): Promise<boolean> {
    try {
      const resp = await this.http.get(`${this.serverUrl}/api/v1/projects`);
      return resp.status === 200;
    } catch (e) {
      return false;
    }
  }

  /**
   * Get the configured http client (with cookies attached)
   */
  getHttpClient() {
    return this.http;
  }

  /**
   * Get the cookie jar for sharing with other clients
   */
  getCookieJar(): CookieJar {
    return this.cookies;
  }
}
