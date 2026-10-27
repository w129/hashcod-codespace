import { Prism } from 'prism-react-renderer';
import registerBash from './highlighting/prism-bash.js';
import registerRuby from './highlighting/prism-ruby.js';
import registerJava from './highlighting/prism-java.js';
registerBash(Prism); registerRuby(Prism); registerJava(Prism);
export const MarkdownPrism = Prism;
