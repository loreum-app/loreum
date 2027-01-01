import { PageHeader } from "@/components/page-header";
import { CodeBlock } from "@/components/docs/code-block";
import {
  EXAMPLE_MCP_URL,
  LOCAL_MCP_URL,
  PUBLIC_ORIGIN,
} from "@/components/docs/mcp-urls";
import {
  Callout,
  Code,
  DocLink,
  H2,
  H3,
  List,
  P,
  Steps,
  Ui,
} from "@/components/docs/prose";

export const metadata = { title: "Connect AI with MCP" };

export default function McpDocsPage() {
  return (
    <>
      <PageHeader
        eyebrow="AI & integrations"
        title="Connect AI with MCP"
        lede="Loreum is a remote MCP server. Connect Claude, ChatGPT, Cursor, or any MCP client to a world, and the assistant can search and read everything in it and, if you allow it, create and edit content."
      />

      <H2 id="how-it-works">How it works</H2>
      <P>
        Every world has its own MCP URL, shown under <Ui>Settings</Ui>, then{" "}
        <Ui>Connect AI and API keys</Ui>, in the app:
      </P>
      <CodeBlock label="MCP URL" code={EXAMPLE_MCP_URL} />
      <P>
        When an app connects to that URL, it sends you to Loreum to sign in. You
        choose whether the app may only read or may also write, then approve.
        There is nothing to copy or paste. Each approval becomes a{" "}
        <Ui>connected app</Ui> in the world&apos;s settings, and disconnecting
        it there stops every token that app holds at once.
      </P>
      <P>
        Under the hood this is standard OAuth 2.1: client ID metadata documents
        or dynamic client registration, PKCE (S256), short-lived access tokens,
        rotating refresh tokens, and tokens bound to exactly one world&apos;s
        URL. A token issued for one world is rejected by every other
        world&apos;s URL, even on the same account.
      </P>

      <H2 id="connect">Connecting a client</H2>

      <H3 id="claude">Claude (web, desktop, and mobile)</H3>
      <Steps
        items={[
          <>
            Open Claude&apos;s <Ui>Settings</Ui>, then <Ui>Connectors</Ui>, then{" "}
            <Ui>Add custom connector</Ui>.
          </>,
          <>
            Paste your world&apos;s MCP URL. Under OAuth client, keep{" "}
            <Ui>Use Anthropic&apos;s hosted client metadata</Ui>, which is the
            recommended option and is supported by Loreum.
          </>,
          <>
            Choose <Ui>Connect</Ui> and approve access on the Loreum page that
            opens.
          </>,
          "Enable the connector in a conversation. It also appears in Claude Code.",
        ]}
      />

      <H3 id="claude-code">Claude Code</H3>
      <CodeBlock
        label="Terminal"
        code={`claude mcp add --transport http loreum ${EXAMPLE_MCP_URL}`}
      />
      <P>
        Claude Code opens your browser to sign in the first time, or when you
        run <Code>/mcp</Code>. Tokens refresh in the background.
      </P>

      <H3 id="chatgpt">ChatGPT</H3>
      <P>
        In <Ui>Settings</Ui>, then <Ui>Connectors</Ui>, choose <Ui>Create</Ui>.
        Name the connector, paste your world&apos;s MCP URL, choose OAuth, and
        approve on the Loreum page that opens. Standard connectors and deep
        research use the <Code>search</Code> and <Code>fetch</Code> tools, with
        citation links back to your world. Turn on <Ui>Developer mode</Ui> under{" "}
        <Ui>Connectors</Ui>, then <Ui>Advanced</Ui>, to use every tool.
      </P>

      <H3 id="cursor">Cursor</H3>
      <P>
        Add the server to <Code>.cursor/mcp.json</Code>. Cursor handles the
        sign-in itself.
      </P>
      <CodeBlock
        label=".cursor/mcp.json"
        code={`{
  "mcpServers": {
    "loreum": { "url": "${EXAMPLE_MCP_URL}" }
  }
}`}
      />

      <H3 id="other-clients">Other clients</H3>
      <P>
        Any client that speaks MCP over Streamable HTTP and supports OAuth works
        the same way, including Windsurf, VS Code, and the MCP Inspector.
        Clients that only send fixed headers can use an{" "}
        <DocLink href="/docs/api-keys">API key</DocLink> instead.
      </P>

      <H2 id="access">Read and write access</H2>
      <List
        items={[
          <>
            <Ui>Read</Ui> connections see the read tools only.
          </>,
          <>
            <Ui>Read and write</Ui> connections also see the write tools. Every
            tool declares whether it is destructive, so clients can ask you
            before deleting anything.
          </>,
        ]}
      />
      <P>
        The full list is in the{" "}
        <DocLink href="/docs/mcp/tools">tool reference</DocLink>. Clients keep a
        copy of the tool list, so when a Loreum release changes the tools,
        reconnect or refresh the connector to load the new ones.
      </P>

      <Callout title="Every write is recorded">
        Changes an AI client makes are logged in{" "}
        <DocLink href="/docs/change-history">change history</DocLink> with the
        client&apos;s name, and you can preview and undo them there. Connect
        with read-only access if you&apos;d rather the assistant didn&apos;t
        edit your canon.
      </Callout>

      <H2 id="prompts">Example prompts</H2>
      <List
        items={[
          "“Who are the main characters in my world, and how are they connected?”",
          "“Summarise everything that happened during the Flood.”",
          "“Create a location called Saltmere in the Southern Shoals, tagged port.”",
          "“Make Ilsa a member of the Ember Choir from the Flood until her exile.”",
          "“Write a lore article on the Ember Rite and link it to the Ember Choir.”",
          "“Draft the opening scene of chapter one from Ilsa’s point of view, following the style guide.”",
        ]}
      />

      <H2 id="self-hosting">Self-hosting</H2>
      <P>
        The MCP server and its OAuth authorization server are part of the Loreum
        API. Set <Code>PUBLIC_API_URL</Code> to the exact origin users will
        paste, for example <Code>{PUBLIC_ORIGIN}</Code>, and{" "}
        <Code>WEB_URL</Code> to the web app&apos;s origin.
      </P>
      <List
        items={[
          <>
            Hosted clients such as claude.ai require HTTPS and must be able to
            reach <Code>/.well-known/oauth-authorization-server</Code> on the
            API origin.
          </>,
          <>
            Behind Cloudflare, allow AI crawlers or add a WAF skip rule for the
            MCP and OAuth paths. Otherwise the &ldquo;Block AI bots&rdquo;
            setting drops hosted clients&apos; authenticated requests at the
            edge.
          </>,
          <>
            Locally, the endpoint is <Code>{LOCAL_MCP_URL}</Code>.
          </>,
        ]}
      />
      <P>
        The source is on{" "}
        <DocLink href="https://github.com/loreum-app/loreum">GitHub</DocLink>.
      </P>
    </>
  );
}
