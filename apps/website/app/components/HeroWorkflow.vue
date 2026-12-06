<template>
  <figure class="w-full" aria-labelledby="hero-workflow-caption">
    <svg viewBox="0 0 520 360" class="h-auto w-full" role="img" aria-labelledby="hero-workflow-title hero-workflow-desc">
      <title id="hero-workflow-title">How Comforge sits between agents and repositories</title>
      <desc id="hero-workflow-desc">Coding agents such as Claude Code, Codex and OpenCode reach Comforge through its CLI, MCP server or SDK. Comforge provides retrieval, governance, artifacts and a ledger, and works against repositories, committed knowledge and evidence.</desc>
      <g font-family="ui-sans-serif, system-ui, sans-serif">
        <rect x="20" y="14" width="480" height="64" rx="10" class="fill-graphite-100 dark:fill-graphite-900 stroke-graphite-300 dark:stroke-graphite-700" />
        <text x="260" y="42" text-anchor="middle" class="fill-graphite-950 dark:fill-graphite-50" font-size="15" font-weight="600">Your coding agents</text>
        <text x="260" y="62" text-anchor="middle" class="fill-graphite-600 dark:fill-graphite-300" font-size="12">Claude Code · Codex · OpenCode · any MCP client</text>
        <path d="M260 80v42" class="stroke-ember-600 dark:stroke-ember-400" stroke-width="2" marker-end="url(#arrow)" />
        <text x="272" y="106" class="fill-graphite-600 dark:fill-graphite-300" font-size="11">CLI · MCP · SDK</text>
        <rect x="20" y="126" width="480" height="108" rx="12" class="fill-graphite-950 stroke-ember-500 dark:stroke-ember-400" stroke-width="2" />
        <text x="44" y="156" class="fill-ember-300" font-size="13" font-weight="700" letter-spacing="2">COMFORGE</text>
        <g font-size="12" class="fill-graphite-100">
          <rect x="40" y="170" width="104" height="44" rx="6" class="fill-graphite-900" /><text x="92" y="197" text-anchor="middle">Retrieval</text>
          <rect x="156" y="170" width="104" height="44" rx="6" class="fill-graphite-900" /><text x="208" y="197" text-anchor="middle">Governance</text>
          <rect x="272" y="170" width="104" height="44" rx="6" class="fill-graphite-900" /><text x="324" y="197" text-anchor="middle">Artifacts</text>
          <rect x="388" y="170" width="96" height="44" rx="6" class="fill-graphite-900" /><text x="436" y="197" text-anchor="middle">Ledger</text>
        </g>
        <path d="M260 236v42" class="stroke-ember-600 dark:stroke-ember-400" stroke-width="2" marker-end="url(#arrow)" />
        <text x="272" y="262" class="fill-graphite-600 dark:fill-graphite-300" font-size="11">governed writes · verified reads</text>
        <rect x="20" y="282" width="480" height="64" rx="10" class="fill-graphite-100 dark:fill-graphite-900 stroke-graphite-300 dark:stroke-graphite-700" />
        <text x="260" y="310" text-anchor="middle" class="fill-graphite-950 dark:fill-graphite-50" font-size="15" font-weight="600">Repositories · Knowledge · Evidence</text>
        <text x="260" y="330" text-anchor="middle" class="fill-graphite-600 dark:fill-graphite-300" font-size="12">issues, pull requests, committed docs, artifacts</text>
      </g>
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0L10 5L0 10z" class="fill-ember-600 dark:fill-ember-400" />
        </marker>
      </defs>
    </svg>
    <figcaption id="hero-workflow-caption" class="sr-only">Agents → Comforge (CLI, MCP, SDK) → repositories, knowledge and evidence.</figcaption>
  </figure>
</template>
