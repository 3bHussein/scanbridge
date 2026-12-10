<script setup>
import { onMounted, ref } from 'vue';

const scanner = ref(null);
const documents = ref([]);

// The scanner hands the finished files to your code: send them however your app does,
// here with fetch to /api/upload. A thrown error is shown to the user in the scanner.
async function send(files, { signal }) {
  const body = new FormData();
  files.forEach((file, i) => body.append(files.length > 1 ? `document[${i}]` : 'document', file));
  const res = await fetch('/api/upload', { method: 'POST', body, signal });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message ?? `Upload failed (${res.status})`);
  return data;
}

onMounted(() => {
  scanner.value.saveHandler = send;
});

function onSaved(event) {
  documents.value.push(...event.detail.result.files);
}
</script>

<template>
  <main>
    <h1>Attach scanned documents</h1>
    <scanbridge-scanner ref="scanner" simple save-label="Attach to claim" @scanbridge:saved="onSaved" />
    <h2>Attached</h2>
    <p v-if="documents.length === 0">Nothing yet.</p>
    <ul v-else>
      <li v-for="d in documents" :key="d.name">{{ d.name }} ({{ Math.round(d.size / 1024) }} KB)</li>
    </ul>
  </main>
</template>

<style>
main { font-family: system-ui, sans-serif; max-width: 1100px; margin: 2rem auto; padding: 0 1rem; }
scanbridge-scanner { height: 600px; }
</style>
