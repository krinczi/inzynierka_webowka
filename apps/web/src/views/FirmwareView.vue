<template>
  <section class="grid">
    <div class="panel">
      <div class="panel-header">
        <h2>Dodaj firmware</h2>
        <button class="primary-button" type="button" @click="createFirmware">
          <i class="pi pi-plus" />
          Dodaj
        </button>
      </div>
      <div class="form-row">
        <label class="field">
          Wersja
          <input v-model="form.version" />
        </label>
        <label class="field">
          Plik
          <input v-model="form.fileName" />
        </label>
        <label class="field">
          Rozmiar
          <input v-model.number="form.sizeBytes" type="number" min="1" />
        </label>
        <label class="field">
          Checksum
          <input v-model="form.checksum" />
        </label>
        <label class="field">
          S3 key
          <input v-model="form.s3Key" />
        </label>
      </div>
    </div>

    <section class="panel">
      <table class="data-table">
        <thead>
          <tr>
            <th>Wersja</th>
            <th>Plik</th>
            <th>Rozmiar</th>
            <th>Checksum</th>
            <th>S3</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="entry in firmware" :key="entry.id">
            <td>{{ entry.version }}</td>
            <td>{{ entry.fileName }}</td>
            <td>{{ Math.round(entry.sizeBytes / 1024) }} KB</td>
            <td>{{ entry.checksum }}</td>
            <td>{{ entry.s3Key }}</td>
          </tr>
        </tbody>
      </table>
    </section>
  </section>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { api } from '../services/api';

const firmware = ref<Array<Record<string, any>>>([]);
const form = reactive({
  version: '1.4.4',
  fileName: 'stm32h753-1.4.4.bin',
  sizeBytes: 2621440,
  checksum: 'sha256:demo',
  s3Key: 'firmware/stm32h753/1.4.4.bin'
});

async function load() {
  firmware.value = await api<Array<Record<string, any>>>('/firmware');
}

async function createFirmware() {
  await api('/firmware', {
    method: 'POST',
    body: JSON.stringify(form)
  });
  await load();
}

onMounted(load);
</script>
