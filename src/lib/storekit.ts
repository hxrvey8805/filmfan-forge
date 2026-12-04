import {Capacitor,registerPlugin,type PluginListenerHandle} from '@capacitor/core';
import type {StoreProductId,StoreTransaction} from '../../supabase/functions/_shared/storekit-catalog';
import type {SandboxReceipt} from './apple-sandbox-client';
export interface StorePrice {id:StoreProductId;name:string;price:string;monthlyEquivalent?:string;annualSavingPercent?:number}
export interface NativePurchases {
  manageSubscriptions(options:{environment:'Production'|'Sandbox'}):Promise<void>;
  status():Promise<{enabled:boolean;environment:string}>;
  products():Promise<{products:StorePrice[]}>;
  purchase(options:{productId:StoreProductId;accountToken:string}):Promise<{state:'purchased'|'pending'|'cancelled';transaction?:StoreTransaction}>;
  restore(options:{accountToken:string}):Promise<{transactions:StoreTransaction[]}>;
  history(options:{accountToken:string}):Promise<{transactions:StoreTransaction[]}>;
  finish(options:{id:string;accountToken:string}):Promise<void>;
  sandboxStatus(options?:{refresh:true}):Promise<{enabled:boolean;environment:string;configured?:boolean;reason?:string}>;
  sandboxProducts():Promise<{products:StorePrice[]}>;
  sandboxPurchase(options:{productId:StoreProductId;accountToken:string}):Promise<{state:'purchased'|'pending'|'cancelled';receipt?:SandboxReceipt}>;
  sandboxHistory(options:{accountToken:string}):Promise<{receipts:SandboxReceipt[]}>;
  sandboxRestore(options:{accountToken:string}):Promise<{receipts:SandboxReceipt[]}>;
  sandboxFinish(options:{id:string;accountToken:string}):Promise<void>;
  productionStatus():Promise<{enabled:boolean;environment:string}>;
  productionProducts():Promise<{products:StorePrice[]}>;
  productionPurchase(options:{productId:StoreProductId;accountToken:string}):Promise<{state:'purchased'|'pending'|'cancelled';receipt?:import('./apple-purchases').ProductionReceipt}>;
  productionHistory(options:{accountToken:string}):Promise<{receipts:import('./apple-purchases').ProductionReceipt[]}>;
  productionRestore(options:{accountToken:string}):Promise<{receipts:import('./apple-purchases').ProductionReceipt[]}>;
  productionFinish(options:{id:string;accountToken:string}):Promise<void>;
  reviewStatus():Promise<{enabled:boolean;environment:string;refundTestingEnabled?:boolean}>;
  reviewTestRefund(options:{accountToken:string}):Promise<{state:'submitted'|'cancelled'}>;
  reviewProducts():Promise<{products:StorePrice[]}>;
  reviewPurchase(options:{productId:StoreProductId;accountToken:string}):Promise<{state:'purchased'|'pending'|'cancelled';receipt?:SandboxReceipt}>;
  reviewHistory(options:{accountToken:string}):Promise<{receipts:SandboxReceipt[]}>;
  reviewRestore(options:{accountToken:string}):Promise<{receipts:SandboxReceipt[]}>;
  reviewFinish(options:{id:string;accountToken:string}):Promise<void>;
  addListener(event:'transactionsChanged',listener:()=>void):Promise<PluginListenerHandle>;
}
export const nativePurchases=Capacitor.getPlatform()==='ios'?registerPlugin<NativePurchases>('CineGeekPurchases'):null;
