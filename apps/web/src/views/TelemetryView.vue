<template>
  <section class="grid">
    <div class="panel">
      <div class="panel-header">
        <h2>Filtry</h2>
        <button class="primary-button" type="button" @click="load">
          <i class="pi pi-refresh" />
          Odśwież
        </button>
      </div>
      <div class="form-row">
        <label class="field">
          Urządzenie
          <select v-model="filters.deviceId">
            <option value="">Wszystkie</option>
            <option v-for="device in devices" :key="device.id" :value="device.id">
              {{ device.name }}
            </option>
          </select>
        </label>
        <label class="field">
          Typ pomiaru
          <select v-model="filters.type">
            <option value="">Wszystkie</option>
            <option value="temperature">temperature</option>
            <option value="humidity">humidity</option>
            <option value="voltage">voltage</option>
            <option value="current">current</option>
            <option value="signal">signal</option>
          </select>
        </label>
        <label class="field">
          Limit
          <input v-model.number="filters.limit" type="number" min="1" max="500" />
        </label>
      </div>
    </div>

    <section class="panel chart-box">
      <div class="panel-header">
        <h2>Historia pomiarów</h2>
      </div>
      <VChart class="chart" :option="chartOption" autoresize />
    </section>

    <section class="panel">
      <table class="data-table">
        <thead>
          <tr>
            <th>Urządzenie</th>
            <th>Parametr</th>
            <th>Wartość</th>
            <th>Czas</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="entry in telemetry" :key="entry.id">
            <td>{{ deviceName(entry.deviceId) }}</td>
            <td>{{ entry.metric }}</td>
            <td>{{ entry.value }} {{ entry.unit }}</td>
            <td>{{ new Date(entry.recordedAt).toLocaleString() }}</td>
          </tr>
        </tbody>
      </table>
    </section>
  </section>
</template>

<script setup lang="ts">
import { LineChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import { use } from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsOption } from 'echarts';
import { computed, onMounted, reactive, ref } from 'vue';
import VChart from 'vue-echarts';
import { api } from '../services/api';
import { useRealtimeRefresh } from '../services/realtime';

use([CanvasRenderer, LineChart, GridComponent, TooltipComponent, LegendComponent]);

interface Device {
  id: string;
  name: string;
}

interface TelemetryEntry {
  id: string;
  deviceId: string;
  metric: string;
  value: number;
  unit: string;
  recordedAt: string;
}

const devices = ref<Device[]>([]);
const telemetry = ref<TelemetryEntry[]>([]);
const filters = reactive({
  deviceId: '',
  type: '',
  limit: 120
});

const chartOption = computed<EChartsOption>(() => {
  const groups = new Map<string, TelemetryEntry[]>();
  for (const entry of telemetry.value.slice().reverse()) {
    const key = `${deviceName(entry.deviceId)} ${entry.metric}`;
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }

  return {
    tooltip: { trigger: 'axis' },
    legend: { top: 0 },
    grid: { top: 48, left: 42, right: 18, bottom: 40 },
    xAxis: {
      type: 'category',
      data: telemetry.value
        .slice()
        .reverse()
        .map((entry) => new Date(entry.recordedAt).toLocaleTimeString())
    },
    yAxis: { type: 'value' },
    series: Array.from(groups.entries()).map(([name, entries]) => ({
      name,
      type: 'line',
      smooth: true,
      showSymbol: false,
      data: entries.map((entry) => entry.value)
    }))
  };
});

async function load() {
  const params = new URLSearchParams();
  if (filters.deviceId) params.set('deviceId', filters.deviceId);
  if (filters.type) params.set('type', filters.type);
  params.set('limit', String(filters.limit));
  telemetry.value = await api<TelemetryEntry[]>(`/telemetry?${params.toString()}`);
}

async function refreshLiveData() {
  devices.value = await api<Device[]>('/devices');
  await load();
}

function deviceName(id: string) {
  return devices.value.find((device) => device.id === id)?.name ?? id;
}

onMounted(refreshLiveData);
useRealtimeRefresh(['iot.status', 'iot.telemetry'], refreshLiveData);
</script>
