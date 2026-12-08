import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

export interface RecordedHttpRequest {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: string;
}

export type TestHttpHandler = (
  request: RecordedHttpRequest,
  response: ServerResponse,
) => void | Promise<void>;

export interface TestHttpServer {
  origin: string;
  requests: RecordedHttpRequest[];
  close(): Promise<void>;
}

export async function startTestHttpServer(
  handler: TestHttpHandler,
): Promise<TestHttpServer> {
  const requests: RecordedHttpRequest[] = [];
  const server = createServer((incoming, response) => {
    let body = "";
    incoming.setEncoding("utf8");
    incoming.on("data", (chunk) => {
      body += chunk;
    });
    incoming.on("end", () => {
      const request: RecordedHttpRequest = {
        method: incoming.method ?? "",
        url: incoming.url ?? "",
        headers: incoming.headers,
        body,
      };
      requests.push(request);
      void Promise.resolve(handler(request, response)).catch((error) => {
        response.statusCode = 500;
        response.end(String(error));
      });
    });
  });
  const listening = Promise.withResolvers<void>();
  server.listen(0, "127.0.0.1", listening.resolve);
  await listening.promise;
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Test HTTP server did not bind to a TCP port");
  }
  return {
    origin: `http://127.0.0.1:${address.port}`,
    requests,
    async close(): Promise<void> {
      const closed = Promise.withResolvers<void>();
      server.close(() => closed.resolve());
      server.closeAllConnections();
      await closed.promise;
    },
  };
}

interface MockRequestOptions {
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  responseType?: string;
  requestObserver?: (xhr: XMLHttpRequest) => void;
}

export async function mockZoteroHttpRequest(
  method: string,
  url: string,
  options: MockRequestOptions = {},
): Promise<XMLHttpRequest> {
  let body: BodyInit | undefined;
  if (typeof options.body === "string") {
    body = options.body;
  } else if (options.body) {
    body = options.body.buffer.slice(
      options.body.byteOffset,
      options.body.byteOffset + options.body.byteLength,
    ) as ArrayBuffer;
  }
  const response = await fetch(url, {
    method,
    headers: options.headers,
    body,
  });
  const xhr = {
    status: response.status,
    response: "",
    responseText: "",
    onprogress: null as (() => void) | null,
    getResponseHeader(name: string): string | null {
      return response.headers.get(name);
    },
  };
  options.requestObserver?.(xhr as unknown as XMLHttpRequest);
  if (response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      xhr.response += decoder.decode(value, { stream: true });
      xhr.responseText = xhr.response;
      xhr.onprogress?.();
    }
    xhr.response += decoder.decode();
    xhr.responseText = xhr.response;
  }
  xhr.onprogress?.();
  return xhr as unknown as XMLHttpRequest;
}
