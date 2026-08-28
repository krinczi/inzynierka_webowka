<template>
  <figure class="telemetry-chart-figure" role="img" :aria-label="description">
    <VChart class="telemetry-chart" :option="option" autoresize />
    <figcaption class="sr-only">{{ description }}</figcaption>
  </figure>
</template>

<script setup lang="ts">
import { LineChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import { use } from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsOption } from 'echarts';
import VChart from 'vue-echarts';

use([CanvasRenderer, LineChart, GridComponent, TooltipComponent, LegendComponent]);

defineProps<{
  option: EChartsOption;
  description: string;
}>();
</script>
