# Super Crush monitoring

## Convex logs

1. Open the Super Crush deployment in the Convex dashboard. Use **Logs** for recent requests and **Health** for latency and limit trends.
2. For historical logs, open **Settings → Integrations** for that deployment and choose a log stream. Axiom requires a dataset and a token with ingest access. Use a dataset per environment and label records by deployment.
3. Verify the stream by making a request against the selected deployment. Find its `function_execution` event and verify the deployment name, function path, status, duration, and request ID. Convex log streams require Pro. The dashboard and CLI can be used independently. [Convex log streams](https://docs.convex.dev/production/integrations/log-streams) · [Axiom integration setup](https://axiom.co/docs/send-data/convex)

```sh
bunx convex logs --deployment dev --history 0 --success --jsonl
```

Use the request ID from a client error to find the corresponding function executions. Keep log access restricted. Avoid logging Firebase credentials, Mux stream keys and playback tokens, webhook bodies, or chat content. [Convex debugging guide](https://docs.convex.dev/functions/debugging) · [CLI logs reference](https://docs.convex.dev/cli/reference/logs)

## Signals to watch

| Signal | Check |
| --- | --- |
| Chat send latency | Compare the script's client-side p95 to the 500 ms target, alongside `chat:send` server execution time. Queueing, retries, and network time contribute to the difference. |
| Live chat and presence | Watch failures and mutation retries for `chat:send` and `live:heartbeat`. Confirm the viewer snapshot reaches the requested concurrency and falls after the run. |
| Limits and concurrency | Inspect read limits on chat subscriptions and analytics. Check `concurrency_stats`, mutation retries, and `scheduler_stats` delay for contention or queued work. |
| Stream lifecycle | For a stuck session, check Mux delivery and the Convex webhook processor. Compare the event time with the session status and `lastEventAt`. |
| Background cleanup | Investigate repeated failures in `users/deletionProvider:remove` and scheduler delays. Tail the relevant deployment before retrying a disposable test. |

Filter the provider's view to `function_execution` and group by function path, deployment, and status. Open the associated request ID for an individual failure. [Log event schema](https://docs.convex.dev/production/integrations/log-streams#log-event-schema)

## Development load test

1. Start a disposable public broadcast on your development deployment with open chat, slow mode off, and no existing viewers or messages. Copy its session ID from the watch URL.
2. Run the script with Node 22.18 or newer. It reads the Firebase client and Admin configuration from your local environment and requires that the Convex URLs match the named development deployment.

   ```sh
   node --env-file=.env --env-file=.env.local scripts/load/live-chat.ts --session SESSION_ID
   ```

3. The default maintains 1,000 independent viewer presence sessions across 40 WebSocket connections and sends 20 chat messages per second for 30 seconds. Set `--connections 1000` to also exercise 1,000 independent subscriptions. For a smoke run, add `--viewers 10 --rate 2 --seconds 10`. The script uses disposable Firebase users for chat and schedules their account deletion when it finishes. End the test broadcast when you are done.
4. Confirm that the reported peak reaches 1,000 viewers, all scheduled sends are acknowledged, and client p95 is below 500 ms from scheduled send to acknowledgment. Compare dispatch delay with mutation latency if it misses the target. Check Convex Logs for execution failures during the run. Viewer heartbeats expire after about 25 seconds, and the next snapshot updates the count.

Creator analytics count completed broadcasts by their end time in the selected reporting period. The per-broadcast window includes the start and excludes the end. Chat counts include messages that were soft-removed. New followers are current follow relationships created during the broadcast. Historic reaction totals from before timestamp collection are shown as recorded.
