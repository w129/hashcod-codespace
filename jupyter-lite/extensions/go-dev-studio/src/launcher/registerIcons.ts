// The eight Go Dev Studio icons (supplied by the owner, src/icons/) as JupyterLab icons.
import { LabIcon } from '@jupyterlab/ui-components';
import * as d from './iconData';

export const icons = {
  fileCreator: new LabIcon({ name: 'godev:go-file-creator', svgstr: d.goFileCreatorSvg }),
  completion: new LabIcon({ name: 'godev:smart-completion', svgstr: d.smartCompletionSvg }),
  inspector: new LabIcon({ name: 'godev:code-inspector', svgstr: d.codeInspectorSvg }),
  refactor: new LabIcon({ name: 'godev:smart-refactor', svgstr: d.smartRefactorSvg }),
  testLab: new LabIcon({ name: 'godev:go-test-lab', svgstr: d.goTestLabSvg }),
  debugger: new LabIcon({ name: 'godev:go-debugger', svgstr: d.goDebuggerSvg }),
  modules: new LabIcon({ name: 'godev:go-module-manager', svgstr: d.goModuleManagerSvg }),
  database: new LabIcon({ name: 'godev:database-explorer', svgstr: d.databaseExplorerSvg }),
};
