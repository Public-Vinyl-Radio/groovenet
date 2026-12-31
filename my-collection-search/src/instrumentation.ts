import * as Sentry from "@sentry/nextjs";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("../sentry.server.config");
    // Zero-downtime deploys (#1477): two app colours run side by side for a
    // moment, and the old one drains on SIGTERM. Every timer below is safe to
    // run in both (database claims, leases, unique keys or idempotent passes);
    // long jobs also skip starting while this process drains.
    const { watchForShutdown } = await import("@/server/services/drainState");
    watchForShutdown();
    // Returns a provider job whose lease ran out to its queue (#1677). Idempotent: it
    // acts only on a job it takes off a processing list, so both colours may run it.
    const { startProviderJobReaper } = await import("@/server/services/providerJobService");
    startProviderJobReaper();
    // Counts of outbound calls and AI usage, flushed to Postgres about every
    // minute (#1519). It adds to the hourly rows, so both colours can run it.
    const { startUsageRollup } = await import("@/server/services/apiUsageService");
    startUsageRollup();
    const { startBackupScheduler } = await import("@/server/services/backupRunnerService");
    startBackupScheduler();

    // Raw vinyl audio is transient: without this the ingest volume grows until
    // the disk fills (#269).
    const { startIngestSweeper } = await import("@/server/services/ingestSweeperService");
    startIngestSweeper();

    // Removes trashed audio once AUDIO_TRASH_RETENTION_DAYS has passed (#1719).
    // Removing a batch that is already gone is a no-op, so both colours may run it.
    const { startAudioTrashPurge } = await import("@/server/services/audioTrashService");
    startAudioTrashPurge();

    // Without this a crashed worker strands its chunk in `processing` forever
    // and the sweeper will not release the file until its age backstop (#276).
    const { startIngestReaper } = await import("@/server/services/ingestLifecycleService");
    startIngestReaper();

    // Backstop for #303: catches audio that gained a fingerprint job outside
    // the PATCH /api/tracks transition trigger, or missed it because
    // fingerprint-service had no engine registered at the time.
    const { startFingerprintBackfill } =
      await import("@/server/services/fingerprintBackfillService");
    startFingerprintBackfill();

    // Backstop for #304: `ingestLifecycleService.report()` aggregates a
    // source's detections into spins immediately, but nothing previously
    // re-ran that pass — this catches whatever the immediate trigger missed.
    const { startPlayAggregation } = await import("@/server/services/playAggregationService");
    startPlayAggregation();

    // Embedding generation is a queue, not an inline request-path call, so a
    // provider outage retries instead of silently leaving tracks without
    // embeddings (#385).
    const { startEmbeddingQueueWorker } = await import("@/server/services/embeddingQueueService");
    startEmbeddingQueueWorker();

    // Discogs imports are background jobs in Postgres (#1274). The worker
    // also resumes an import a restart cut short, once its lease runs out.
    const { startDiscogsImportWorker } = await import("@/server/services/discogsImportWorker");
    startDiscogsImportWorker();

    // Opens the MQTT connection (a no-op without MQTT_URL) and starts the
    // silence/clear sweep for the now-playing state machine (#465). The
    // fast path — `ingestLifecycleService.recordDetections` feeding
    // `nowPlayingTrackerService.observe()` — needs no startup of its own.
    const { startNowPlayingTracker } = await import("@/server/services/nowPlayingTrackerService");
    startNowPlayingTracker();

    // Nightly backstop for #377: the admin mutations that change the
    // taxonomy or the collection's genre links (merge, reparent,
    // reconciliation apply) trigger a recompute themselves, but this covers
    // anything else that moved the inputs since the last one.
    const { startGenreSimilarityRefresh } =
      await import("@/server/services/genreSimilarityService");
    startGenreSimilarityRefresh();

    // Discogs marketplace prices for wanted albums (#1396). Hourly, but it only
    // does work for libraries that switched "Track Discogs prices" on, and
    // never on a page view.
    const { startMarketRefresh } = await import("@/server/services/albumMarketService");
    startMarketRefresh();

    // APNs pushes for the iOS lock-screen session of house players (#1550).
    // Off without APNS_* and the player worker; a lease row keeps it to one
    // colour during a deploy.
    const { startNowPlayingPush } = await import("@/server/push/nowPlayingPushService");
    startNowPlayingPush();

    // Banner notifications (#1577): delivers the outbox. Off, with no timer,
    // without APNS_*. Both colours run it; SKIP LOCKED claims send each row once.
    const { startNotificationDrainer } = await import("@/server/notifications/notificationService");
    startNotificationDrainer();

    // Album of the day (#1627): three vinyl picks each morning for profiles that
    // switched the category on, and their hits. Both colours run it: a day is
    // stored once under an advisory lock and its push is claimed once.
    const { startAlbumOfTheDay } = await import("@/server/albumOfTheDay/albumOfTheDayService");
    startAlbumOfTheDay();
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    await import("../sentry.edge.config");
  }
}

export const onRequestError = Sentry.captureRequestError;
