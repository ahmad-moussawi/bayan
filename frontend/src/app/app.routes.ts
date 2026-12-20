import { inject } from '@angular/core';
import { Router, Routes } from '@angular/router';
import { WorkspaceRouteSinkComponent } from './core/routing/workspace-route-sink.component';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () =>
      import('./layout/shell.component').then((m) => m.ShellComponent),
    children: [
      {
        path: '',
        pathMatch: 'full',
        component: WorkspaceRouteSinkComponent,
        data: { kind: 'home' },
      },
      {
        path: 'overview',
        component: WorkspaceRouteSinkComponent,
        data: { kind: 'overview' },
      },
      {
        path: 'db/:db',
        component: WorkspaceRouteSinkComponent,
        data: { kind: 'database' },
      },
      {
        path: 'db/:db/tables/new',
        component: WorkspaceRouteSinkComponent,
        data: { kind: 'create-table' },
      },
      {
        path: 'db/:db/tables/:table',
        pathMatch: 'full',
        redirectTo: (route) =>
          inject(Router).createUrlTree(
            ['/db', route.params['db'], 'tables', route.params['table'], 'data'],
            { queryParams: route.queryParams }
          ),
      },
      {
        path: 'db/:db/tables/:table/:subView',
        component: WorkspaceRouteSinkComponent,
        data: { kind: 'table' },
      },
      {
        path: 'db/:db/programmables/:kind/:name',
        component: WorkspaceRouteSinkComponent,
        data: { kind: 'programmable' },
      },
      {
        path: 'sql',
        pathMatch: 'full',
        component: WorkspaceRouteSinkComponent,
        data: { kind: 'sql' },
      },
      {
        path: 'sql/:tabId',
        component: WorkspaceRouteSinkComponent,
        data: { kind: 'sql' },
      },
      {
        path: 'api-servers',
        pathMatch: 'full',
        component: WorkspaceRouteSinkComponent,
        data: { kind: 'dev-api' },
      },
      {
        path: 'api-servers/:endpointId',
        pathMatch: 'full',
        redirectTo: (route) =>
          inject(Router).createUrlTree(
            ['/api-servers', route.params['endpointId'], 'overview'],
            { queryParams: route.queryParams }
          ),
      },
      {
        path: 'api-servers/:endpointId/:dashTab',
        component: WorkspaceRouteSinkComponent,
        data: { kind: 'dev-api' },
      },
      {
        path: 'transfer',
        pathMatch: 'full',
        redirectTo: (route) =>
          inject(Router).createUrlTree(['/transfer', 'export'], {
            queryParams: route.queryParams,
          }),
      },
      {
        path: 'transfer/:mode',
        component: WorkspaceRouteSinkComponent,
        data: { kind: 'transfer' },
      },
      {
        path: 'admin',
        pathMatch: 'full',
        redirectTo: (route) =>
          inject(Router).createUrlTree(['/admin', 'metrics'], {
            queryParams: route.queryParams,
          }),
      },
      {
        path: 'admin/:section',
        component: WorkspaceRouteSinkComponent,
        data: { kind: 'admin' },
      },
    ],
  },
  {
    path: '**',
    redirectTo: '',
  },
];
