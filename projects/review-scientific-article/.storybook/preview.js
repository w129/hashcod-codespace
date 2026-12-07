import '../cover.css';
import '../icons/icons.css';
import '../components/topt-gate.css';
import '../components/dashboard.css';
import '../components/topt-gate.js';

/** @type { import('@storybook/html').Preview } */
const preview = {
  parameters: {
    layout: 'fullscreen',
    backgrounds: {
      default: 'paper',
      values: [{ name: 'paper', value: '#f8f7f3' }],
    },
  },
};

export default preview;
