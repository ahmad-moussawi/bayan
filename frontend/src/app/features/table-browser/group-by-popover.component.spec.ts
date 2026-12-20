import { TestBed } from '@angular/core/testing';
import { GroupAggregate, GroupBySpec } from '../../core/models/database.model';
import { GroupByPopoverComponent } from './group-by-popover.component';

describe('GroupByPopoverComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [GroupByPopoverComponent],
    }).compileComponents();
  });

  it('adds category and date columns with granularity quick picks and manages aggregates', () => {
    const fixture = TestBed.createComponent(GroupByPopoverComponent);
    fixture.componentRef.setInput('columns', [
      { name: 'category', type: 'varchar(64)', nullable: false },
      { name: 'amount', type: 'decimal(10,2)', nullable: false },
      { name: 'created_at', type: 'datetime', nullable: false },
    ]);
    fixture.componentRef.setInput('groupBy', []);
    fixture.componentRef.setInput('aggregates', []);

    const gbEmitted: GroupBySpec[][] = [];
    const aggEmitted: GroupAggregate[][] = [];
    fixture.componentInstance.groupByChange.subscribe((g) => {
      gbEmitted.push(g);
      fixture.componentRef.setInput('groupBy', g);
    });
    fixture.componentInstance.aggregatesChange.subscribe((a) => {
      aggEmitted.push(a);
      fixture.componentRef.setInput('aggregates', a);
    });
    fixture.detectChanges();

    const host: HTMLElement = fixture.nativeElement;

    // Add category
    (host.querySelector('[data-testid="group-add-col-category"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(gbEmitted[0]).toEqual([{ column: 'category' }]);

    // Add created_at grouped by month
    (host.querySelector('[data-testid="group-add-date-created_at-month"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(gbEmitted[1]).toEqual([
      { column: 'category' },
      { column: 'created_at', granularity: 'month' },
    ]);

    // Change granularity to year
    (host.querySelector('[data-testid="group-active-gran-1-year"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(gbEmitted[2]).toEqual([
      { column: 'category' },
      { column: 'created_at', granularity: 'year' },
    ]);

    // Aggregates section is visible and defaults to numeric column "amount"
    const addAggBtn = host.querySelector('[data-testid="group-agg-add-btn"]') as HTMLButtonElement;
    expect(addAggBtn).toBeTruthy();
    addAggBtn.click();
    fixture.detectChanges();
    expect(aggEmitted[0]).toEqual([{ fn: 'SUM', column: 'amount' }]);

    // Clear resets both
    (host.querySelector('[data-testid="group-clear-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(gbEmitted[3]).toEqual([]);
    expect(aggEmitted[1]).toEqual([]);
  });
});
