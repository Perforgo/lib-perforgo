import {
  onLCP,
  onTTFB,
  onINP,
  onCLS,
  TTFBMetricWithAttribution,
  LCPMetricWithAttribution,
  INPMetricWithAttribution,
  CLSMetricWithAttribution,
} from "web-vitals/attribution";
import { uid } from "uid";

interface ExcludeDomain {
  domainName: string;
  matchType?: "exact" | "includes";
}

export interface PerforgoFeatures {
  /**
   * @deprecated The `lcp` option is now always enabled. Manage metric tracking through the Perforgo dashboard.
   */
  lcp?: boolean;

  /**
   * @deprecated The `inp` option is now always enabled. Manage metric tracking through the Perforgo dashboard.
   */
  inp?: boolean;

  /**
   * @deprecated
   * - Use `inp` instead
   * - The `inp` & `fid` option is now always enabled. Manage metric tracking through the Perforgo dashboard.
   */
  fid?: boolean;

  /**
   * @deprecated The `ttfb` option is now always enabled. Manage metric tracking through the Perforgo dashboard.
   */
  ttfb?: boolean;

  /**
   * @deprecated The `cls` option is now always enabled. Manage metric tracking through the Perforgo dashboard.
   */
  cls?: boolean;

  /**
   * @deprecated The `fcp` option is no longer used. FCP is not collected by Perforgo.
   */
  fcp?: boolean;

  /**
   * Passing a boolean is deprecated: resource monitoring is now always enabled.
   * Manage it through the Perforgo dashboard, or pass an object to set `sampleRate`.
   */
  resourceMonitoring?:
    | {
        /**
         * @deprecated The `images` option is now always enabled. Manage metric tracking through the Perforgo dashboard.
         */
        images?: boolean;

        /**
         * @deprecated The `excludedDomains` option is now configured through the Perforgo dashboard.
         */
        excludedDomains?: ExcludeDomain[];

        /**
         * @description
         * - Controls the sample rate for image collection.
         * - Defaults to `100%`.
         * - Prevents exhausting event quota quickly on image heavy applications.
         */
        sampleRate?: number;
      }
    /**
     * @deprecated Resource monitoring is now always enabled. Manage it through the Perforgo dashboard.
     */
    | boolean;
}

export interface PerforgoParams {
  appId: string;
  enabledFeatures?: PerforgoFeatures;
  domainName?: string;
}

interface ResourceMonitoringResultToSend {
  perforgo_resource_id: string;
  resource_domain: string;
  resource_path: string;
  hostname: string;
  type: PerformanceResourceTiming["initiatorType"];
  transfer_size: number;
  page_path: string;
  captured_at: string;
}

interface AdditionalWebVitalData {
  hostname: string;
  page_path: string;
}

type WebVitalMetric =
  | LCPMetricWithAttribution
  | INPMetricWithAttribution
  | TTFBMetricWithAttribution
  | CLSMetricWithAttribution;

type WebVitalMetricWithAdditionalData = WebVitalMetric & AdditionalWebVitalData;

type ResourceMonitoringResultsToSend = Array<ResourceMonitoringResultToSend>;

const DEFAULT_RESOURCE_SAMPLE_RATE = 1;

/**
 * Only images whose transfer size is over this many bytes are sent. The
 * Perforgo dashboard only stores and shows images above 200KB, so anything
 * smaller would be discarded on arrival.
 */
const MIN_IMAGE_TRANSFER_SIZE_BYTES = 200_000;

export default class Perforgo implements PerforgoParams {
  declare appId;
  declare enabledFeatures;
  declare domainName;
  declare _apiEndpoint;

  resourceMonitoringResultsToSend: ResourceMonitoringResultsToSend;
  timeoutId: number | null;
  requestThrottleMs: number;
  sending: boolean;
  webVitalsQueue: Set<WebVitalMetricWithAdditionalData>;
  _initialised: boolean;
  #warnedInvalidSampleRate = false;

  constructor(params: PerforgoParams) {
    this.appId = params.appId;

    this.enabledFeatures = params?.enabledFeatures || {};

    this.domainName = params?.domainName || window.location.hostname;

    this.webVitalsQueue = new Set();

    if (!import.meta.env.DEV) {
      this._apiEndpoint = "https://ingest.perforgo.com/api/events";
    } else {
      this._apiEndpoint = "http://localhost:3000/api/events";
    }

    this.resourceMonitoringResultsToSend = [];

    this.timeoutId = null;

    this.requestThrottleMs = 3000;

    this.sending = false;

    this._initialised = false;
  }

  init() {
    if (this._initialised) return;

    if (!this.appId) {
      /* eslint-disable-next-line */
      console.error(
        "You need to specify a Perforgo App ID. Analytics reporting is disabled.",
      );

      return;
    }

    this._initialised = true;

    /**
     *
     * LCP only reported on initial page load.
     * LCP requires interaction with page before being reported.
     * https://web.dev/articles/vitals-spa-faq
     *
     */
    onLCP((e) =>
      this.#addToQueue(e, {
        hostname: window?.location?.hostname,
        page_path: window?.location?.pathname,
      }),
    );

    onINP(
      (e) => {
        this.#addToQueue(e, {
          hostname: window?.location?.hostname,
          page_path: window?.location?.pathname,
        });
      },
      { reportAllChanges: true },
    );

    onTTFB((e) =>
      this.#addToQueue(e, {
        hostname: window?.location?.hostname,
        page_path: window?.location?.pathname,
      }),
    );

    onCLS((e) =>
      this.#addToQueue(e, {
        hostname: window?.location?.hostname,
        page_path: window?.location?.pathname,
      }),
    );

    const observer = new PerformanceObserver((entries) => {
      entries.getEntries().forEach((entry: PerformanceEntry) => {
        if (entry.entryType === "resource") {
          const resourceEntry = entry as PerformanceResourceTiming;
          this.#buildResourceMonitoringPayload(resourceEntry);
        }
      });
    });

    observer.observe({ type: "resource", buffered: true });

    const records = observer.takeRecords();
    records.forEach((record) => {
      if (record.entryType === "resource") {
        const resourceEntry = record as PerformanceResourceTiming;
        this.#buildResourceMonitoringPayload(resourceEntry);
      }
    });

    this.timeoutId = setTimeout(
      async () => await this.#batchSendAnalytics(),
      this.requestThrottleMs,
    );

    // Report all available metrics whenever the page is backgrounded or unloaded.
    addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        this.#flushQueue();
      }
    });
  }

  get apiEndpoint() {
    return this._apiEndpoint;
  }

  async #batchSendAnalytics() {
    if (this.sending || !this.resourceMonitoringResultsToSend.length) return;

    /**
     * Take everything currently pending out of the queue. Anything captured
     * while this request is in flight is pushed onto the (now empty) queue and
     * picked up by the next batch, so no result is ever sent twice and the
     * queue never grows beyond one batch window.
     */
    const batch = this.resourceMonitoringResultsToSend.splice(0);

    const body = JSON.stringify({
      appId: this.appId,
      group_type: "resource",
      data: batch,
    });

    this.sending = true;

    try {
      await fetch(this.apiEndpoint, {
        body,
        method: "POST",
        keepalive: true,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
      });
    } catch (e) {
      // Dropped rather than re-queued so memory stays bounded if ingest is unreachable.
      /* eslint-disable-next-line */
      console.log(e);
    } finally {
      this.sending = false;

      // Results captured while the request was in flight.
      if (this.resourceMonitoringResultsToSend.length) this.#resetTimeout();
    }
  }

  #resetTimeout() {
    if (this.timeoutId) clearTimeout(this.timeoutId);

    this.timeoutId = setTimeout(
      async () => await this.#batchSendAnalytics(),
      this.requestThrottleMs,
    );
  }

  #toKB(octets: number) {
    return octets;
  }

  #getSampleRate() {
    const resourceMonitoring = this.enabledFeatures?.resourceMonitoring;

    if (typeof resourceMonitoring !== "object") {
      return DEFAULT_RESOURCE_SAMPLE_RATE;
    }

    /**
     * Accept numeric strings too (e.g. values read from env vars or runtime
     * config), which the old `sampleRate ?? 0.1` behaviour let through.
     */
    const raw: unknown = resourceMonitoring.sampleRate;
    if (raw == null || (typeof raw === "string" && raw.trim() === "")) {
      return DEFAULT_RESOURCE_SAMPLE_RATE;
    }

    const sampleRate = Number(raw);
    if (Number.isFinite(sampleRate) && sampleRate >= 0 && sampleRate <= 1) {
      return sampleRate;
    }

    if (!this.#warnedInvalidSampleRate) {
      this.#warnedInvalidSampleRate = true;
      /* eslint-disable-next-line */
      console.warn(
        `Perforgo: invalid resourceMonitoring.sampleRate ${JSON.stringify(raw)}; expected a number between 0 and 1. Using the default of ${DEFAULT_RESOURCE_SAMPLE_RATE}.`,
      );
    }
    return DEFAULT_RESOURCE_SAMPLE_RATE;
  }

  #buildResourceMonitoringPayload(entry: PerformanceResourceTiming) {
    this.#resetTimeout();

    /**
     * Perforgo currently only supports tracking image metrics, and only
     * images large enough for the dashboard to store.
     *
     * This also skips cached images and cross-origin images served without a
     * Timing-Allow-Origin header, as both report a transferSize of 0.
     */
    if (
      entry.initiatorType === "img" &&
      entry.transferSize > MIN_IMAGE_TRANSFER_SIZE_BYTES &&
      Math.random() < this.#getSampleRate()
    ) {
      this.resourceMonitoringResultsToSend.push({
        perforgo_resource_id: uid(),
        resource_domain: new URL(entry.name).hostname,
        resource_path: new URL(entry.name).pathname,
        hostname: this.domainName,
        type: entry.initiatorType,
        transfer_size: this.#toKB(entry.transferSize),
        page_path: window.location.pathname,
        captured_at: new Date().toISOString(),
      });
    }
  }

  #addToQueue(metric: WebVitalMetric, additionalData: AdditionalWebVitalData) {
    this.webVitalsQueue.add({
      ...metric,
      ...additionalData,
    });
  }

  #serialiseWebVital(metric: WebVitalMetricWithAdditionalData) {
    const common = {
      id: metric.id,
      name: metric.name,
      value: metric.value,
      delta: metric.delta,
      rating: metric.rating,
      hostname: metric.hostname,
      page_path: metric.page_path,
      captured_at: new Date().toISOString(),
    };

    if (metric.name === "LCP") {
      return {
        ...common,
        navigationType: metric.navigationType,
        attribution: {
          timeToFirstByte: metric.attribution.timeToFirstByte,
          target: metric.attribution.target,
        },
        entries: metric.entries.map((entry) => {
          return {
            loadTime: entry.loadTime,
            renderTime: entry.renderTime,
            startTime: entry.startTime,
            entryType: entry.entryType,
          };
        }),
      };
    }

    if (metric.name === "TTFB") {
      return {
        ...common,
        navigationType: metric.navigationType,
        attribution: {
          requestDuration: metric.attribution.requestDuration,
        },
      };
    }

    if (metric.name === "INP") {
      return {
        ...common,
        attribution: {
          target: metric.attribution.interactionTarget,
          interactionType: metric.attribution.interactionType,
        },
      };
    }

    if (metric.name === "CLS") {
      return {
        ...common,
        value: metric.value,
        attribution: {
          target: metric.attribution.largestShiftTarget,
        },
      };
    }
  }

  #flushQueue() {
    if (this.webVitalsQueue.size > 0) {
      const body = JSON.stringify({
        appId: this.appId,
        group_type: "web_vitals",
        data: Array.from(this.webVitalsQueue).flatMap(this.#serialiseWebVital),
      });

      fetch(this.apiEndpoint, {
        body,
        method: "POST",
        keepalive: true,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
      });

      this.webVitalsQueue.clear();
    }
  }
}
