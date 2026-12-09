# Model providers

The app talks to a model through four environment variables. Any provider that
serves the OpenAI chat completion shape can be used, and the provider can be
swapped without a code change.

| Variable | What it is |
|----------|------------|
| `MINIMAX_API_KEY` | The key of the provider. |
| `MINIMAX_API_BASE_URL` | The base URL of the provider. |
| `MINIMAX_API_PATH` | The path of the chat completion endpoint. Defaults to `/text/chatcompletion_v2`. |
| `MINIMAX_MODEL` | The model id the provider knows. |

If a provider does not implement the json mode, the request is sent again
without it and the object is read out of the answer, so a provider only has to
serve the chat completion shape.

## Providers that cost nothing

### Google AI Studio (Gemini) — recommended

A key is free and needs no card: https://aistudio.google.com/apikey

```
MINIMAX_API_KEY=<your key>
MINIMAX_API_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
MINIMAX_API_PATH=/chat/completions
MINIMAX_MODEL=gemini-3.5-flash-lite
```

The free models are gemini-3.1-flash-lite, gemini-3.5-flash-lite,
gemini-3.6-flash, gemini-3.8-flash and gemini-4-hydrogen. Google publishes a
free tier of 200 requests a minute and 10,000 a day for some models; the
quota of every other model is shown in AI Studio.

Measured on 9 December 2026: gemini-3.5-flash-lite answers 200 every time,
gemini-2.5-flash-lite answers 404 for a new account, and gemini-3.8-flash and
gemini-4-hydrogen answer 503 when demand is high.

A key created in AI Studio now starts with the letters AQ instead of the older
AIza prefix. Such a key works on the OpenAI compatible path with a Bearer
header, which is what this application uses. It does not work on the native
Gemini path with a Bearer header.

One thing to know: Google's terms say that only paid services may serve API
clients to end users in the EEA, Switzerland and the UK.

### Groq

A key is free and needs no card: https://console.groq.com/keys

```
MINIMAX_API_KEY=<your key>
MINIMAX_API_BASE_URL=https://api.groq.com/openai/v1
MINIMAX_API_PATH=/chat/completions
MINIMAX_MODEL=openai/gpt-oss-120b
```

The free plan is 30 requests a minute and 1,000 a day, 8,000 tokens a minute
and 200,000 a day. Groq has announced that the free models move to 10 requests
a minute and 100 a day on 14 December 2026, which is enough for a demo and
not enough for a pipeline.

### Ollama, on the machine

No key, no account, no card. The local server does not check the key.

```
brew install ollama
ollama pull gpt-oss:20b
```

```
MINIMAX_API_KEY=ollama
MINIMAX_API_BASE_URL=http://localhost:11434/v1
MINIMAX_API_PATH=/chat/completions
MINIMAX_MODEL=gpt-oss:20b
```

## MiniMax itself

There is no free tier for the text models: they are pay as you go.
MiniMax-M3.1-Flash costs $0.15 per million input tokens and $0.60 per million
output tokens, so a demo costs cents. New accounts are sometimes given trial
credits, but the official pages do not promise a fixed amount.

A key is created at
https://platform.minimax.io/user-center/basic-information/interface-key and
the defaults of the app already point at it.

```
MINIMAX_API_KEY=<your key>
MINIMAX_API_BASE_URL=https://api.minimax.io/v1
MINIMAX_API_PATH=/text/chatcompletion_v2
MINIMAX_MODEL=MiniMax-M3
```

## What the app shows

The row of a draft says which generator wrote it and whether a model was
configured, and a research report says the model and the token counts. A
draft that was composed by the rule based composer is never presented as
model written.
