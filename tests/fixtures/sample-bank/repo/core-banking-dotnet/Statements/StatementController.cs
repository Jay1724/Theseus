using System;
using ExampleBank.Data;

namespace ExampleBank.Statements
{
    public class StatementController
    {
        private readonly StatementRepository repository = new StatementRepository();

        public string[] Get(string accountNo)
        {
            return repository.Lines(accountNo);
        }
    }
}
