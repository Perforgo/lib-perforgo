# Perforgo

This is the code responsible for capturing performance events on the browser and forwarding them to the Perforgo analytical system for processing and showing on the Perforgo dashboard.

[Sign up](https://app.perforgo.com) for free to start capturing and monitoring performance events, and show your boss the amazing improvements you're making!

## Contents

- [Installation Methods](#installation)
  - [CDN](#cdn)
  - [NPM](#npm)
  - [Nuxt 3 Module](#nuxt-3-module)
  - [Next.js (App Router)](#nextjs-app-router)
- [Resource Sampling](#resource-monitoring-sample-rate)
- [Available Options](#available-options)

## Installation

The Perforgo library can be installed in a variety of ways:

### CDN

The easiest way to use Perforgo is to add the script into the `<head>` of every page on your website. This way you get automatic updates when we apply new changes to the Perforgo script.

```
<script async src="https://cdn.jsdelivr.net/npm/@perforgo/lib@latest/dist/cdn/perforgo.umd.js" onload="
  const perforgoInstance = new Perforgo({
    appId: 'YOUR_APP_ID',
    domainName: 'YOUR_DOMAIN_NAME',
  });
  perforgoInstance.init();">
</script>
```

### NPM

1. Install the package from NPM

```
npm install @perforgo/lib@latest
```

2. Import the package into your JavaScript file

```
import Perforgo from '@perforgo/lib'
```

3. Configure the Perforgo instance

```
const perforgo = new Perforgo({
    appId: 'your-perforgo-generated-id',
    domainName: 'your-domain.com'
})
```

4. Initialise your new Perforgo instance

```
perforgo.init()
```

### Nuxt 3 Module

We've developed a handy Nuxt module which slots Perforgo neatly into the Nuxt lifecycle.

You can view the package [here](https://github.com/Perforgo/nuxt-perforgo).

### Next.js (App Router)

1. Create client component <PerforgoScript />

```
'use client'

import Script from 'next/script'

export function PerforgoScript() {
  return (
    <Script
      src="https://cdn.jsdelivr.net/npm/@perforgo/lib@latest/dist/cdn/perforgo.umd.js"
      strategy="afterInteractive"
      onLoad={() => {
        const perforgoInstance = new (window as any).Perforgo({
          appId: 'YOUR_APP_ID',
          domainName: 'YOUR_DOMAIN_NAME',
        })
        perforgoInstance.init()
      }}
    />
  )
}
```

2. Add to layout

```
import { PerforgoScript } from './PerforgoScript'

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        {children}
        <PerforgoScript />
      </body>
    </html>
  )
}
```

## Resource monitoring sample rate

Only images with a transfer size over **200KB** are recorded, as these are the images the Perforgo dashboard stores and shows. Cached images, and cross-origin images served without a `Timing-Allow-Origin` header, report a transfer size of 0 and are not recorded.

Qualifying images are recorded at a **100% sample rate by default** (`sampleRate: 1`). On very high-traffic sites you can reduce this to save event quota:

```
resourceMonitoring: {
    sampleRate: 0.05 // record 5% of image events
}
```

## Available options

### `PerforgoParams`

These are the top-level options passed to `new Perforgo({...})`.

| Option            | Type               | Required | Default                    | Description                                     |
| ----------------- | ------------------ | -------- | -------------------------- | ----------------------------------------------- |
| `appId`           | `string`           | Yes      | —                          | Your Perforgo application ID                    |
| `domainName`      | `string`           | No       | `window.location.hostname` | The domain name associated with captured events |
| `enabledFeatures` | `PerforgoFeatures` | No       | All features enabled       | Configure which performance features are active |

### `PerforgoFeatures`

All features are enabled by default. Set any to `false` to disable.

| Option               | Type                                   | Default | Description                                                                                          |
| -------------------- | -------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------- |
| `lcp`                | `boolean`                              | `true`  | Capture Largest Contentful Paint events                                                              |
| `inp`                | `boolean`                              | `true`  | Capture Interaction to Next Paint events                                                             |
| `ttfb`               | `boolean`                              | `true`  | Capture Time to First Byte events                                                                    |
| `cls`                | `boolean`                              | `true`  | Capture Cumulative Layout Shift events                                                               |
| `fcp`                | `boolean`                              | `true`  | Capture First Contentful Paint events                                                                |
| `resourceMonitoring` | `boolean \| ResourceMonitoringOptions` | `true`  | Monitor resource loading performance. Pass `false` to disable, or an object for fine-grained control |

### `ResourceMonitoringOptions`

Passed as an object to `resourceMonitoring` for fine-grained control.

| Option            | Type              | Default | Description                                                           |
| ----------------- | ----------------- | ------- | --------------------------------------------------------------------- |
| `images`          | `boolean`         | `true`  | Track image resource timing events                                    |
| `sampleRate`      | `number`          | `1`     | Fraction of image events over 200KB to record (0–1). Defaults to 100% |
| `excludedDomains` | `ExcludeDomain[]` | `[]`    | Domains to exclude from resource monitoring                           |

### `ExcludeDomain`

| Option       | Type                    | Required | Default   | Description                                                                                        |
| ------------ | ----------------------- | -------- | --------- | -------------------------------------------------------------------------------------------------- |
| `domainName` | `string`                | Yes      | —         | The domain name to exclude                                                                         |
| `matchType`  | `"exact" \| "includes"` | No       | `"exact"` | Whether to match the full hostname exactly, or exclude any hostname that includes the given string |
