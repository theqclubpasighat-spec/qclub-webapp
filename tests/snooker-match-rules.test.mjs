import test from "node:test";
import assert from "node:assert/strict";
import {createFrame,createMatch,pot,miss,foul,freeBall,chooseRespot,undo,completeFrame} from "../src/lib/snooker-rules.js";
test("red-colour sequence tracks score, break and turn",()=>{let f=createFrame(0);f=pot(f,"red");assert.equal(f.scores[0],1);assert.equal(f.redsRemaining,14);f=pot(f,"black");assert.equal(f.scores[0],8);assert.equal(f.phase,"RED");f=miss(f);assert.equal(f.breaks[0],0);assert.equal(f.currentPlayer,1);});
test("free ball scores as red without removing a red",()=>{let f=freeBall(createFrame(0),true);f=pot(f,"blue");assert.equal(f.scores[0],1);assert.equal(f.redsRemaining,15);assert.equal(f.phase,"COLOUR");});
test("foul awards points to opponent and ends break",()=>{let f=pot(pot(createFrame(0),"red"),"pink");f=foul(f,6);assert.equal(f.scores[1],6);assert.equal(f.breaks[0],0);assert.equal(f.currentPlayer,1);});
test("final black tie requires respot and selection",()=>{let f={...createFrame(0),redsRemaining:0,phase:"FINAL_COLOURS",scores:[27,27]};for(const k of ["yellow","green","brown","blue","pink"])f=pot(f,k);f=pot(f,"black");assert.equal(f.status,"RESPOT_REQUIRED");f=chooseRespot(f,1);f=pot(f,"black");assert.equal(f.status,"COMPLETE");assert.equal(f.winner,1);});
test("undo restores prior frame state",()=>{const a=createFrame(0),b=pot(a,"red"),c=undo(b);assert.deepEqual(c.scores,a.scores);assert.equal(c.redsRemaining,15);assert.equal(c.events.length,0);});
test("match frame win is counted once",()=>{let m=createMatch({tableKey:"t1",tableName:"T1",playerNames:["A","B"],bestOf:3});m.currentFrame={...m.currentFrame,status:"COMPLETE",winner:0,scores:[10,5]};m=completeFrame(m);assert.deepEqual(m.framesWon,[1,0]);assert.equal(m.currentFrame.resultSaved,true);});
