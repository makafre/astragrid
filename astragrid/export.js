// Format on the page, where the site's functions and DOM elements are available.
const writers = new Map();
const control = 'a,button,input,select,textarea,audio,video,[role="button"],[role="link"]';

function valueForFile(format, column, row, grid, cellValue, controls, text) {
  let value = cellValue(column, row, grid);
  if (value instanceof Element) {
    if (value.matches(control)) {
      controls.add(column);
      return null;
    }
    const copy = value.cloneNode(true);
    copy.querySelectorAll(control).forEach(item => item.remove());
    value = copy.textContent.trim();
    if (!value) controls.add(column);
  }
  if (value === null || value === '') return null;
  if (typeof value !== 'string' && !Number.isFinite(value)) {
    throw new Error('Invalid value for ' + column.field);
  }
  text.add(column);
  if (format === 'xlsx' && !column.dynamic && ['number', 'date'].includes(column.excelType)) {
    return row[column.field];
  }
  return String(value);
}

// One background writer per format, shared by all grids on the page.
function writerFor(format) {
  let entry = writers.get(format);
  if (entry) return entry;
  const worker = new Worker(new URL('writer.js', import.meta.url), {type: 'module'});
  entry = {
    worker, pending: new Set(),
    retire(error) {
      if (writers.get(format) !== entry) return;
      writers.delete(format);
      worker.terminate();
      for (const fail of entry.pending) fail(error);
    },
  };
  worker.addEventListener('error', () => {
    const error = new Error('Unable to start the file writer.');
    error.moduleFailed = true;
    entry.retire(error);
  });
  writers.set(format, entry);
  return entry;
}

function write(format, data) {
  const entry = writerFor(format);
  return new Promise((resolve, reject) => {
    const {port1, port2} = new MessageChannel();
    const finish = () => {
      entry.pending.delete(fail);
      port1.close();
    };
    const fail = error => {
      finish();
      reject(error);
    };
    entry.pending.add(fail);
    port1.onmessage = ({data}) => {
      if (data?.error === 'module-load-failed') {
        const error = new Error(data.error);
        error.moduleFailed = true;
        entry.retire(error);
        return;
      }
      finish();
      if (data instanceof Blob && data.size) resolve(data);
      else reject(new Error(data?.error));
    };
    try {
      entry.worker.postMessage({format, ...data}, [port2]);
    } catch (error) {
      entry.retire(error);
    }
  });
}

export async function exportFile(format, data, grid, cellValue, active) {
  const {columns, rows, repeat} = data;
  const controls = new Set();
  const text = new Set();
  let start = performance.now();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    rows[i] = columns.map(column => valueForFile(format, column, row, grid, cellValue, controls, text));
    if (i % 128 === 0 && performance.now() - start > 10) {
      await new Promise(resolve => setTimeout(resolve, 0));
      if (!active()) return;
      start = performance.now();
    }
  }
  // A mixed column keeps its text, leaving only the controls blank.
  for (let i = columns.length - 1; i >= 0; i--) {
    if (controls.has(columns[i]) && !text.has(columns[i])) {
      columns.splice(i, 1);
      for (const row of rows) row.splice(i, 1);
    }
  }
  const index = repeat === null ? 0 : columns.findIndex(c => c.field === repeat);
  if (!columns.length || index < 0) throw new Error('Missing export column.');
  const file = await write(format, {columns, rows, repeat: index});
  if (!active()) return;
  const link = document.createElement('a');
  link.download = grid.name + '.' + format;
  link.href = URL.createObjectURL(file);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
