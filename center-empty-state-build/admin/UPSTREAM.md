# Administrator dashboard: references

- **Layout and visual structure** follow the e-commerce dashboard of akveo/ngx-admin (https://github.com/akveo/ngx-admin, MIT, Copyright (c) 2017 akveo.com; licence text in `NGX-ADMIN-LICENSE.txt`): header, sidebar menu with a FEATURES-style group, two stat cards, traffic list, tabbed orders/profit chart with legend, country card with ranking and a progress column. ngx-admin is an Angular + Nebular application; none of its Angular code is used. The dashboard is re-implemented in React.
- **Components:** Animate UI (`../animate-ui/`: Accordion, Checkbox, Highlight, Progress; MIT + Commons Clause, used inside the Hashcod application) with `motion`.
- **Colours** are the platform's black-and-white palette.
- **Every figure is real**: it comes from `GET /api/admin/user-stats` (aggregates of the platform's Supabase accounts, `admin-stats-lib.php`). There is no sample data; if the accounts cannot be read the panel says so instead of showing numbers.
