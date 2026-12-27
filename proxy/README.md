# Joon web proxy

Build on a POSIX host with a C compiler and OpenSSL development libraries:

```sh
make
./proxy 8765
```

Set `EXPO_PUBLIC_PROXY_URL` to the proxy origin when building the web app. A
remote proxy used from an HTTPS page must use HTTPS. The Pages build defaults
to `http://localhost:8765`; browsers that enforce Local Network Access ask the
user to allow Joon to reach the loopback proxy. `JOON_PROXY_ORIGIN` can restrict
CORS to a single web origin. `JOON_PROXY_TOKEN` enables bearer-token checks for
POST requests, with `EXPO_PUBLIC_PROXY_TOKEN` passed by the web app.

The proxy is split by responsibility: `main.c` accepts concurrent clients,
`http.c` handles browser HTTP/CORS, `json.c` and `codec.c` handle wire formats,
`net.c` handles origin sockets and TLS, and each `proxy_*.c` implements one
transport endpoint. `dispatch.c` maps HTTP paths to those handlers.

The listener accepts clients on all local interfaces and gives each request its
own worker, so several browsers and tabs can use it at once. A long `/stream`
connection keeps only its own worker and origin socket busy. Keep
`JOON_PROXY_TOKEN` set when the proxy is reachable by other computers; the
browser build sends the matching `EXPO_PUBLIC_PROXY_TOKEN` value.

For the GitHub Pages build, leave `JOON_PROXY_URL` unset to use
`http://localhost:8765`. Each visitor then runs the proxy on their own computer;
Pages cannot host the C process. Set the repository Actions variable
`JOON_PROXY_URL` later if you move the proxy to a public HTTPS host.

Routes: `/fetch` Gemini, `/titan` Titan, `/tcp` raw TCP protocols, `/tls` TLS
protocols and client identities, `/guppy` Guppy UDP, `/stream` Gemini live
responses, `/adopt` and `/cancel` promoted streams, `/keygen` RSA identities,
and `GET /health`.

Running via cloudflared on my phone.
