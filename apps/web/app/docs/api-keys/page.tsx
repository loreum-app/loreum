import { PageHeader } from "@/components/page-header";
import { CodeBlock } from "@/components/docs/code-block";
import { EXAMPLE_MCP_URL, PUBLIC_API } from "@/components/docs/mcp-urls";
import {
  Callout,
  Code,
  DocLink,
  H2,
  List,
  P,
  Ui,
} from "@/components/docs/prose";

export const metadata = { title: "API keys" };

export default function ApiKeysDocsPage() {
  return (
    <>
      <PageHeader
        eyebrow="AI & integrations"
        title="API keys"
        lede="Keys for one world, for scripts, the REST API, and MCP clients that can't sign in with OAuth."
      />

      <H2 id="create">Creating a key</H2>
      <P>
        Generate a key under <Ui>Settings</Ui>, then{" "}
        <Ui>Connect AI and API keys</Ui>, in the world. A key:
      </P>
      <List
        items={[
          "Works for one world only",
          "Is read-only or read-write",
          "Can have an expiry date",
          "Can be revoked at any time",
        ]}
      />
      <Callout title="Shown once">
        The full key is shown only when you create it. Store it somewhere safe;
        if it&apos;s lost, revoke it and create another.
      </Callout>

      <H2 id="mcp">Using a key with MCP</H2>
      <P>
        Clients that support OAuth don&apos;t need a key; see{" "}
        <DocLink href="/docs/mcp">Connect AI with MCP</DocLink>. For clients
        that only send fixed headers, pass the key as a bearer token:
      </P>
      <CodeBlock
        label="mcp.json"
        code={`{
  "mcpServers": {
    "loreum": {
      "url": "${EXAMPLE_MCP_URL}",
      "headers": { "Authorization": "Bearer lrm_your_api_key" }
    }
  }
}`}
      />
      <CodeBlock
        label="Claude Code"
        code={`claude mcp add --transport http loreum ${EXAMPLE_MCP_URL} \\
  --header "Authorization: Bearer lrm_your_api_key"`}
      />
      <P>
        In Claude&apos;s custom connector dialog, keys go under{" "}
        <Ui>Request headers</Ui> as an <Code>Authorization</Code> header with
        the value <Code>Bearer lrm_…</Code>. The older URL without a world,{" "}
        <Code>{`${PUBLIC_API}/mcp`}</Code>, still accepts API keys.
      </P>

      <H2 id="rest">Using a key with the REST API</H2>
      <P>
        Send the same header to the REST API at <Code>{PUBLIC_API}</Code>.
        Read-only keys are refused on any request that writes. Changes made with
        a key are recorded in{" "}
        <DocLink href="/docs/change-history">change history</DocLink> under the
        key&apos;s name.
      </P>
    </>
  );
}
