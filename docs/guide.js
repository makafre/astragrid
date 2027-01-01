// Keep buttons outside the example so only the original source is copied.
for (const code of document.querySelectorAll('pre > code')) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'copy';
  button.textContent = 'Copy';
  button.setAttribute('aria-live', 'polite');
  code.parentElement.before(button);
  let reset;
  button.addEventListener('click', async () => {
    let copied = false;
    try {
      await navigator.clipboard.writeText(code.textContent);
      copied = true;
    } catch {
      // Older or insecure pages can still copy the selection, or leave it ready for manual copy.
      const selection = window.getSelection();
      selection.selectAllChildren(code);
      copied = document.execCommand?.('copy');
      if (copied) selection.removeAllRanges();
    }
    button.textContent = copied ? 'Copied' : 'Selected';
    clearTimeout(reset);
    reset = setTimeout(() => { button.textContent = 'Copy'; }, 2000);
  });
}
