/**
 * OpenGrok MCP Extension for VS Code
 * 
 * This extension sets up the MCP server integration and provides
 * commands for managing authentication cookies.
 */
import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';

export function activate(context: vscode.ExtensionContext) {
    console.log('OpenGrok MCP Extension activated');

    // wire up the MCP server
    setupMcpConfig(context);

    // register our commands
    context.subscriptions.push(
        vscode.commands.registerCommand('opengrokMcp.updateCookies', promptForCookies)
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('opengrokMcp.showCookieInstructions', displayCookieHelp)
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('opengrokMcp.testConnection', checkConnection)
    );

    // nudge user if cookies aren't set up yet
    const settings = vscode.workspace.getConfiguration('opengrokMcp');
    const existingCookies = settings.get<string>('cookies');
    
    if (!existingCookies || existingCookies.trim() === '') {
        vscode.window.showInformationMessage(
            'OpenGrok: Please configure authentication cookies',
            'Configure Now'
        ).then((choice: string | undefined) => {
            if (choice === 'Configure Now') {
                vscode.commands.executeCommand('opengrokMcp.updateCookies');
            }
        });
    }

    // listen for config changes
    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration((evt: vscode.ConfigurationChangeEvent) => {
            if (evt.affectsConfiguration('opengrokMcp')) {
                vscode.window.showInformationMessage(
                    'OpenGrok configuration changed. Reload window to apply changes.',
                    'Reload Now'
                ).then((choice: string | undefined) => {
                    if (choice === 'Reload Now') {
                        vscode.commands.executeCommand('workbench.action.reloadWindow');
                    }
                });
            }
        })
    );
}

/**
 * Configure the MCP server in VS Code's mcp.json
 */
function setupMcpConfig(context: vscode.ExtensionContext): void {
    const settings = vscode.workspace.getConfiguration('opengrokMcp');
    const configPath = getMcpJsonPath();
    
    // path to bundled server
    const serverPath = path.join(context.extensionPath, 'mcp-server', 'dist', 'index.js');
    
    if (!fs.existsSync(serverPath)) {
        vscode.window.showErrorMessage('OpenGrok MCP server files not found. Try reinstalling the extension.');
        return;
    }

    // read existing config or start fresh
    let mcpJson: any = { servers: {} };
    
    if (fs.existsSync(configPath)) {
        try {
            const raw = fs.readFileSync(configPath, 'utf-8');
            mcpJson = JSON.parse(raw);
        } catch (e) {
            console.error('Failed to parse mcp.json', e);
        }
    }

    // grab our settings
    const grokUrl = settings.get<string>('url') || 'http://localhost:8080/source';
    const authCookies = settings.get<string>('cookies') || '';

    // use whatever node is running vscode
    const nodePath = process.execPath;

    mcpJson.servers = mcpJson.servers || {};
    mcpJson.servers.opengrok = {
        command: nodePath,
        args: [serverPath],
        env: {
            OPENGROK_URL: grokUrl,
            OPENGROK_USE_OAUTH: 'true',
            OPENGROK_COOKIES: authCookies
        }
    };

    // write it back
    try {
        const dir = path.dirname(configPath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        fs.writeFileSync(configPath, JSON.stringify(mcpJson, null, 2));
        console.log('MCP config updated');
    } catch (e) {
        vscode.window.showErrorMessage(`Failed to update MCP configuration: ${e}`);
    }
}

/**
 * Figure out where mcp.json lives on this platform
 */
function getMcpJsonPath(): string {
    const os = process.platform;
    const homeDir = process.env.HOME || process.env.USERPROFILE;
    
    if (os === 'win32') {
        return path.join(process.env.APPDATA || '', 'Code', 'User', 'mcp.json');
    } else if (os === 'darwin') {
        return path.join(homeDir || '', 'Library', 'Application Support', 'Code', 'User', 'mcp.json');
    } else {
        // linux and others
        return path.join(homeDir || '', '.config', 'Code', 'User', 'mcp.json');
    }
}

/**
 * Prompt user to enter their session cookies
 */
async function promptForCookies(): Promise<void> {
    const settings = vscode.workspace.getConfiguration('opengrokMcp');
    const current = settings.get<string>('cookies') || '';

    const input = await vscode.window.showInputBox({
        prompt: 'Paste your OpenGrok authentication cookies',
        placeHolder: 'session_cookie=...; JSESSIONID=...',
        value: current,
        ignoreFocusOut: true,
        validateInput: (val: string) => {
            if (!val || val.trim() === '') {
                return 'Cookies cannot be empty';
            }
            if (!val.includes('JSESSIONID')) {
                return 'Cookies must include JSESSIONID';
            }
            return null;
        }
    });

    if (input) {
        await settings.update('cookies', input, vscode.ConfigurationTarget.Global);
        vscode.window.showInformationMessage(
            'OpenGrok cookies updated! Reload window to apply.',
            'Reload Now',
            'Show Instructions'
        ).then((choice: string | undefined) => {
            if (choice === 'Reload Now') {
                vscode.commands.executeCommand('workbench.action.reloadWindow');
            } else if (choice === 'Show Instructions') {
                displayCookieHelp();
            }
        });
    }
}

/**
 * Show a webview with instructions on getting cookies from browser
 */
function displayCookieHelp(): void {
    const panel = vscode.window.createWebviewPanel(
        'opengrokCookies',
        'How to Get OpenGrok Cookies',
        vscode.ViewColumn.One,
        {}
    );

    panel.webview.html = buildInstructionsHtml();
}

/**
 * Build HTML content for the cookie instructions webview
 */
function buildInstructionsHtml(): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>OpenGrok Cookie Instructions</title>
    <style>
        body {
            font-family: var(--vscode-font-family);
            padding: 20px;
            line-height: 1.6;
        }
        h1 { color: var(--vscode-foreground); }
        ol { padding-left: 20px; }
        li { margin: 10px 0; }
        code {
            background: var(--vscode-textCodeBlock-background);
            padding: 2px 6px;
            border-radius: 3px;
        }
        .warning {
            background: var(--vscode-inputValidation-warningBackground);
            border-left: 4px solid var(--vscode-inputValidation-warningBorder);
            padding: 10px;
            margin: 20px 0;
        }
        .step {
            background: var(--vscode-editor-background);
            padding: 15px;
            margin: 10px 0;
            border-radius: 5px;
        }
    </style>
</head>
<body>
    <h1>🔐 How to Get OpenGrok Authentication Cookies</h1>
    
    <div class="warning">
        ⚠️ <strong>Important:</strong> Cookies expire after ~30 minutes of inactivity. 
        You'll need to refresh them when you see "401 Unauthorized" errors.
    </div>

    <div class="step">
        <h2>Step 1: Open OpenGrok</h2>
        <ol>
            <li>Open your OpenGrok instance in your browser (e.g., <code>http://your-opengrok-instance.com/source</code>)</li>
            <li>Log in with your SSO credentials</li>
        </ol>
    </div>

    <div class="step">
        <h2>Step 2: Open Developer Tools</h2>
        <ol>
            <li>Press <code>F12</code> to open DevTools</li>
            <li>Go to the <strong>Application</strong> tab (or <strong>Storage</strong> in Firefox)</li>
            <li>In the left sidebar, expand <strong>Cookies</strong></li>
            <li>Click on <code>your-opengrok-domain</code></li>
        </ol>
    </div>

    <div class="step">
        <h2>Step 3: Copy Cookie Values</h2>
        <p>You need to copy TWO cookies:</p>
        <ol>
            <li>Find your session cookies (e.g., <code>JSESSIONID</code>) - copy their values</li>
            <li>Find <code>JSESSIONID</code> - copy its value</li>
            <li>Combine them like this:<br>
                <code>session_cookie=VALUE_HERE; JSESSIONID=VALUE_HERE</code>
            </li>
        </ol>
    </div>

    <div class="step">
        <h2>Step 4: Update in VS Code</h2>
        <ol>
            <li>Press <code>Ctrl+Shift+P</code> (or <code>Cmd+Shift+P</code> on Mac)</li>
            <li>Type: <code>OpenGrok: Update Authentication Cookies</code></li>
            <li>Paste your cookie string</li>
            <li>Click "Reload Now" to apply changes</li>
        </ol>
    </div>

    <h2>Done!</h2>
    <p>Now you can search OpenGrok code directly in VS Code chat!</p>
    <p>Try asking: <em>"Search for 'UserAuthentication' in the MyProject project"</em></p>
</body>
</html>`;
}

/**
 * Quick connection test - just prompts user to try a search
 */
async function checkConnection(): Promise<void> {
    const settings = vscode.workspace.getConfiguration('opengrokMcp');
    const authCookies = settings.get<string>('cookies');

    if (!authCookies || authCookies.trim() === '') {
        vscode.window.showWarningMessage(
            'No cookies configured. Set them up first.',
            'Configure Cookies'
        ).then((choice: string | undefined) => {
            if (choice === 'Configure Cookies') {
                vscode.commands.executeCommand('opengrokMcp.updateCookies');
            }
        });
        return;
    }

    vscode.window.showInformationMessage(
        'Testing OpenGrok connection...',
        'Show Instructions'
    ).then((choice: string | undefined) => {
        if (choice === 'Show Instructions') {
            displayCookieHelp();
        }
    });

    // just tell them to try it out
    vscode.window.showInformationMessage(
        'Try asking Copilot: "List all OpenGrok projects"'
    );
}

export function deactivate() {
    // nothing to clean up
}
