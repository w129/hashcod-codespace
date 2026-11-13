import { Notification } from '@jupyterlab/apputils';
export const notify = {
  ok: (m: string) => Notification.success(m, { autoClose: 4000 }),
  info: (m: string) => Notification.info(m, { autoClose: 5000 }),
  warn: (m: string) => Notification.warning(m, { autoClose: 7000 }),
  error: (m: string) => Notification.error(m, { autoClose: 9000 }),
};
