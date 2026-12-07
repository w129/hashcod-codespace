import './dashboard.css';
import './search-bar.js';

export default {
  title: 'Dashboard/SearchBar',
  parameters: { layout: 'padded' },
};

const render = (args) => {
  const wrap = document.createElement('div');
  wrap.appendChild(window.HashcodRsaSearchBar.create(args).element);
  return wrap;
};

export const Default = { render, args: {} };

export const PreFilled = {
  render,
  args: {
    initialTopic: 'LLM clinical diagnosis reproducibility',
    initialApproach: 'quantitative',
    initialLimit: 4,
  },
};

export const Loading = {
  render,
  args: {
    initialTopic: 'CRISPR off-target editing',
    busy: true,
  },
};
