import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { BrokerStore } from './core/broker-store';
import { CostReportPanel } from './components/cost-report';
import { NodesPanel } from './components/nodes-panel';
import { QueueTable } from './components/queue-table';
import { ReplayPanel } from './components/replay-panel';
import { SimControls } from './components/sim-controls';
import { SubmitJob } from './components/submit-job';

@Component({
  selector: 'app-root',
  imports: [SimControls, SubmitJob, QueueTable, NodesPanel, CostReportPanel, ReplayPanel],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit, OnDestroy {
  protected readonly store = inject(BrokerStore);

  ngOnInit(): void {
    this.store.start();
  }

  ngOnDestroy(): void {
    this.store.stop();
  }
}
