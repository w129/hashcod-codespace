/**
 * Storybook CSF3 stories for the Review Scientific Article TOPT Access Gate.
 * Uses synthetic demo values only — never real production codes.
 */
function renderScene(args) {
  const page = document.createElement('div');
  page.className = 'topt-page';

  const bg = document.createElement('div');
  bg.className = 'topt-page__bg';
  bg.setAttribute('aria-hidden', 'true');
  const img = document.createElement('img');
  img.src = new URL('../assets/topt-mountains-trees.webp', import.meta.url).href;
  img.alt = '';
  bg.appendChild(img);
  page.appendChild(bg);

  const main = document.createElement('main');
  main.className = 'topt-page__main';
  const gate = window.HashcodRsaToptGate.create({
    ...args,
    onVerify: async (code) => {
      if (args.demoValidCode && code === args.demoValidCode) {
        return { ok: true };
      }
      return { ok: false, error: 'Invalid TOPT code. Please check and try again.' };
    },
  });
  main.appendChild(gate.element);
  page.appendChild(main);
  return page;
}

export default {
  title: 'Review Scientific Article/ToptGate',
  render: renderScene,
  args: {
    heading: 'Enter the code TOPT to continue',
    buttonLabel: 'Enter',
    length: 7,
    demoValidCode: '0000000',
  },
};

export const Default = {};

export const Filled = {
  args: {
    initialCode: '1234567',
  },
};

export const Verifying = {
  args: {
    initialCode: '1234567',
    initialState: 'verifying',
  },
};

export const InvalidCode = {
  args: {
    initialCode: '1234567',
    initialState: 'error',
    initialMessage: 'Invalid TOPT code. Please check and try again.',
  },
};

export const RateLimited = {
  args: {
    initialCode: '1234567',
    initialState: 'error',
    initialMessage: 'Too many attempts. Please wait before trying again.',
  },
};

export const Verified = {
  args: {
    initialState: 'verified',
  },
};
