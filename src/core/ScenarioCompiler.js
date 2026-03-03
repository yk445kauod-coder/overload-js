/**
 * Overload.js - Scenario Compiler
 */
class ScenarioCompiler {
    constructor() {
        this.scenarios = [];
    }

    compile(scenarioData) {
        if (typeof scenarioData === 'string') {
            try {
                const yaml = require('js-yaml');
                scenarioData = yaml.load(scenarioData);
            } catch (e) {
                throw new Error('Failed to parse YAML scenario: ' + e.message);
            }
        }

        if (!scenarioData.name || !scenarioData.steps || !Array.isArray(scenarioData.steps)) {
            throw new Error('Invalid scenario format: Must have a name and an array of steps.');
        }

        const compiledScenario = {
            name: scenarioData.name,
            description: scenarioData.description || '',
            config: scenarioData.config || {},
            steps: scenarioData.steps.map(step => this.compileStep(step))
        };

        return compiledScenario;
    }

    compileStep(step) {
        if (typeof step === 'string') {
            return { name: step, action: step, thinkTime: 1000 };
        }

        return {
            name: step.name || step.action || 'Unnamed Step',
            action: step.action,
            params: step.params || {},
            thinkTime: step.thinkTime || 1000,
            weight: step.weight || 1,
            onFailure: step.onFailure || 'continue'
        };
    }

    weightedSelect(steps) {
        const totalWeight = steps.reduce((sum, step) => sum + (step.weight || 1), 0);
        let random = Math.random() * totalWeight;
        
        for (const step of steps) {
            if (random < (step.weight || 1)) {
                return step;
            }
            random -= (step.weight || 1);
        }
        return steps[0];
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = ScenarioCompiler;
} else {
    window.OverloadScenarioCompiler = ScenarioCompiler;
}
