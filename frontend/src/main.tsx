import {createRoot} from 'react-dom/client';
import {BrowserRouter, Route, Routes} from 'react-router-dom';
import {Admin} from './admin';
import {Briefing, Home, Layout} from './layout';
import {Mission} from './mission';
import {LiveProvider} from './network';
import {Practice} from './radio';
import './style.css';

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <LiveProvider>
      <Routes>
        <Route element={<Layout/>}>
          <Route index element={<Home/>}/>
          <Route path="practice" element={<Practice/>}/>
          <Route path="mission/*" element={<Mission/>}/>
          <Route path="admin/*" element={<Admin/>}/>
          <Route path="*" element={<Briefing heading="Page unavailable" body="Choose Practice or Mission from the navigation."/>}/>
        </Route>
      </Routes>
    </LiveProvider>
  </BrowserRouter>,
);
