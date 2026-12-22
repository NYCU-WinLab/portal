/** A JSON-RPC refusal, as every other /mcp error is. A 503 is over in a
 * moment, so it says when to try again. */
export const refuse = (
  status: number,
  message: string,
  headers: Record<string, string> = {}
) =>
  Response.json(
    { jsonrpc: "2.0", error: { code: -32000, message }, id: null },
    {
      status,
      headers: { ...(status === 503 && { "retry-after": "5" }), ...headers },
    }
  )
