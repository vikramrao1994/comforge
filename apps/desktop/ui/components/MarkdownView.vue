<script setup lang="ts">
/**
 * Renders Markdown as escaped text in a fixed set of elements (ui/markdown.ts). Nothing here can
 * run a script, load a resource or follow a link: a link shows its words and its address.
 */
import { computed } from "vue";
import { type Block, type Inline, parseMarkdown } from "../markdown.ts";

// `blocks`: already parsed (issue #208: an HTML mockup's inert outline, ui/artifacts.ts).
const props = defineProps<{ source?: string; blocks?: Block[]; label?: string }>();
const blocks = computed(() => props.blocks ?? parseMarkdown(props.source ?? ""));
const tag = (level: number) => `h${Math.min(6, level + 2)}`;
const key = (i: number, r: Inline) => `${i}:${r.t}`;
</script>

<template>
  <div class="markdown" :aria-label="label">
    <template v-for="(b, i) in blocks" :key="i">
      <component :is="tag(b.level)" v-if="b.t === 'heading'" class="md-heading">
        <template v-for="(r, j) in b.inline" :key="key(j, r)">
          <code v-if="r.t === 'code'">{{ r.v }}</code><strong v-else-if="r.t === 'strong'">{{ r.v }}</strong><em v-else-if="r.t === 'em'">{{ r.v }}</em><span v-else-if="r.t === 'link'" class="md-link">{{ r.v }}<span class="md-href"> ({{ r.href }})</span></span><template v-else>{{ r.v }}</template>
        </template>
      </component>
      <p v-else-if="b.t === 'paragraph' || b.t === 'quote'" :class="{ 'md-quote': b.t === 'quote' }">
        <template v-for="(r, j) in b.inline" :key="key(j, r)">
          <code v-if="r.t === 'code'">{{ r.v }}</code><strong v-else-if="r.t === 'strong'">{{ r.v }}</strong><em v-else-if="r.t === 'em'">{{ r.v }}</em><span v-else-if="r.t === 'link'" class="md-link">{{ r.v }}<span class="md-href"> ({{ r.href }})</span></span><template v-else>{{ r.v }}</template>
        </template>
      </p>
      <component :is="b.ordered ? 'ol' : 'ul'" v-else-if="b.t === 'list'">
        <li v-for="(item, j) in b.items" :key="j">
          <template v-for="(r, k) in item" :key="key(k, r)">
            <code v-if="r.t === 'code'">{{ r.v }}</code><strong v-else-if="r.t === 'strong'">{{ r.v }}</strong><em v-else-if="r.t === 'em'">{{ r.v }}</em><span v-else-if="r.t === 'link'" class="md-link">{{ r.v }}<span class="md-href"> ({{ r.href }})</span></span><template v-else>{{ r.v }}</template>
          </template>
        </li>
      </component>
      <pre v-else-if="b.t === 'code'" class="md-code"><code>{{ b.text }}</code></pre>
      <hr v-else-if="b.t === 'rule'" />
    </template>
  </div>
</template>
