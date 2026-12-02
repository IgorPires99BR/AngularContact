import { Component, inject, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { AvisosVisuaisService } from './core/services/avisos-visuais';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  protected readonly title = signal('AngularContact');

  constructor() {
    inject(AvisosVisuaisService).iniciar();
  }
}
