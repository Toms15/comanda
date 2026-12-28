<script setup lang="ts">
import AreaLayout from '../components/AreaLayout.vue'
import PriceListEditor from '../components/PriceListEditor.vue'
</script>

<template>
  <!-- `data-area` turns on the compact sizes: see `compact` in style.css. -->
  <div data-area="admin" class="flex grow flex-col compact:text-base">
    <AreaLayout title="Admin">
      <PriceListEditor />
    </AreaLayout>
  </div>
</template>
